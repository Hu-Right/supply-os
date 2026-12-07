/**
 * /api/user/enterprise — 当前登录用户的企业信息（supplier 企业表）
 *
 * @module app/api/user/enterprise/route
 * @description
 *   GET  按 users.supplier_id 关联 supplier 企业表，返回整行（SELECT * 透传），
 *        供前端分组表格渲染（有则展示、无则 -）；读写严格指向同一个绑定行。
 *   PUT  已绑定：按 supplier 最终表可编辑列白名单 UPDATE 该行（企业信息编辑）。
 *   POST 未绑定：先防重（credit_code 优先、其次公司名）——命中**已认证**行不绑定，
 *        返回 claimRequired 引导走认领审核；命中未认证行与全新建档均走【认领单+临时绑定】
 *        （2026-10-14 统一认领口径：不再裸秒绑，createClaimWithBinding 立认领单、
 *        临时绑定进入待核；后台人工核验执照通过才算真绑定；带执照 7 天审核期，
 *        无执照 1 小时限时上传期）。「认领处理中」由 supplier_claims 的 pending 记录
 *        派生（supplier.claim_status 已退役，ADR-0017），GET 以 hasPendingClaim 下发。
 *        账号侧换绑（分状态）：旧绑定未拿下认证时允许换绑——先显式撤回旧绑定
 *        （解绑 + 作废旧认领）再绑新主体；旧绑定已认证则 400，变更主体只能走后台/客服。
 *        填写字段与 supplier 最终表结构一致（所见即所填），与诊断/审核链路剥离。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError, parseJson } from "@/lib/middleware/route-handler";
import {
} from "@/shared/constants/registration-id";
import { createClaimWithBinding } from "@/lib/services/supplier-claim";
import { certificationNamesViewOf, supplierEnterpriseViewOf } from "@/lib/services/enterprise/view";
import { assertBindingAllowsSubject, readCurrentBinding, assertVerifiedSubjectIdentityStable } from "@/lib/services/enterprise-binding";
import {
  listSupplierSelfReport,
} from "@/lib/services/commodity/supplier-self-report";
import { listCertificationNames } from "@/lib/repos/certification-text";
import { loadIndustryTag } from "@/lib/services/industry/infer";
import { industryTagViewOf } from "@/lib/services/industry/view";
import { enterpriseBodySchema } from "@/lib/services/enterprise/schema";
import {
  claimExpiryFrom,
  ensurePendingClaim,
  guardEnterpriseWrite,
  persistIndustryIfPresent,
  persistSelfReportIfPresent,
  reconcileLicense,
  registrationPatch,
} from "@/lib/services/enterprise/write-helpers";
import { EC_INVALID_PARAMS, EC_INTERNAL_ERROR, EC_ENTERPRISE_NOT_BOUND, EC_ENTERPRISE_CLAIMED_BY_OTHER } from "@/shared/constants/api";
import {
  buyerLicenseOfUser, licenseBelongsToUser, licenseUrlOf, sameEntity, sha256OfLicenseFile, supplierLicenseOfUser,
} from "@/lib/services/license-sharing";
import { licenseFilenameFromUrl } from "@/lib/services/file-upload";

/**
 * 校验本次提交的营业执照：文件名归属当前账号；若与同账号采购方执照同一文件，
 * 强校验主体一致（注册号优先，缺失比归一公司名）。返回可写入的 URL 与 hash。
 */
async function resolveLicenseForSave(
  ctx: ReturnType<typeof getContext>,
  userId: number,
  rawUrl: string | null | undefined,
  candidate: { name: string; regNo: string | null },
  currentFilename: string | null,
): Promise<{ filename: string; url: string; hash: string } | null> {
  if (!rawUrl) return null;
  const filename = licenseFilenameFromUrl(String(rawUrl));
  if (!filename) routeError(400, EC_INVALID_PARAMS, "营业执照文件格式不正确，请重新上传");
  if (filename !== currentFilename && !licenseBelongsToUser(filename, userId)) {
    routeError(400, EC_INVALID_PARAMS, "营业执照文件不属于当前账号，请重新上传");
  }
  const hash = await sha256OfLicenseFile(filename);
  if (!hash) routeError(400, EC_INVALID_PARAMS, "营业执照文件不存在，请重新上传");
  const buyerLicense = await buyerLicenseOfUser(ctx.dbPool, userId).catch(() => null);
  if (buyerLicense && buyerLicense.filename === filename) {
    const entityOk = sameEntity(
      { name: candidate.name, regNo: candidate.regNo },
      { name: buyerLicense.orgName, regNo: buyerLicense.regNo },
    );
    if (!entityOk) {
      routeError(
        400,
        EC_INVALID_PARAMS,
        "该营业执照属于采购方身份的另一主体，不能沿用；请上传本主体的营业执照",
      );
    }
  }
  return { filename, url: licenseUrlOf(filename), hash };
}



export const GET = withRoute(async (req) => {
  const auth = await requireUserKeyOrThrow(req);
  const ctx = getContext();
  const repo = ctx.supplier.directoryRepo;

  const user = await ctx.user.usersRepo.findProfileById(auth.userId);
  const supplierId = user?.supplier_id ? Number(user.supplier_id) : 0;
  const linkStatus = String(user?.supplier_link_status || "none");

  if (!supplierId) {
    const buyerLicense = await buyerLicenseOfUser(ctx.dbPool, auth.userId).catch(() => null);
    return NextResponse.json({
      bound: false,
      linkStatus,
      enterprise: null,
      buyerLicense: buyerLicense ? { ...buyerLicense, sameEntity: null } : null,
      licenseStale: false,
    });
  }

  // 只读自己绑定的那一行。旧逻辑命中「空壳行」时会静默换成同名更完整的行，
  // 造成 GET 展示 A 行、PUT 写 B 行的读写不对称（已认证判定也会跟着错位）；
  // 2026-10-08 实库取证：21 个绑定行的同名重复行数均为 0，该回退已不再替任何人兜底，
  // 按「不保留向后兼容」直接删除：绑到空壳行就在空壳行上补资料，补完即完整。
  const row = await repo.findFullById(supplierId);

  if (!row) {
    const buyerLicense = await buyerLicenseOfUser(ctx.dbPool, auth.userId).catch(() => null);
    return NextResponse.json({
      bound: false,
      linkStatus,
      enterprise: null,
      buyerLicense: buyerLicense ? { ...buyerLicense, sameEntity: null } : null,
      licenseStale: false,
    });
  }

  // 以下 4 项互不依赖（只需 supplierId 与已取到的 row），必须并行：
  // 开发机经 SSH 隧道访问远端库，单次往返固定 ~350ms，串行 4 次就是 1.4 秒起步。
  const industryCode = String(row.industry_code ?? "").trim();
  const [commodityNodes, industry, hasPendingClaim, certificationNamesRaw] =
    await Promise.all([
      listSupplierSelfReport(ctx.dbPool, supplierId).catch(() => []),
      industryCode
        ? loadIndustryTag(ctx.dbPool, industryCode).catch(() => null)
        : Promise.resolve(null),
      ctx.supplier.claimRepo.hasPendingClaim(supplierId).catch(() => false),
      listCertificationNames(ctx.dbPool, supplierId).catch(() => []),
    ]);
  const certificationNames = certificationNamesViewOf(certificationNamesRaw);

  // 营业执照共享：同账号已有采购方执照时返回，供表单「沿用」；只共享文件，不共享审核结论。
  // 两边 hash 不同即提示「对方执照已更新」，但不改任何一侧状态。
  const [buyerLicense, supplierLicense] = await Promise.all([
    buyerLicenseOfUser(ctx.dbPool, auth.userId).catch(() => null),
    supplierLicenseOfUser(ctx.dbPool, auth.userId).catch(() => null),
  ]);
  const sameBuyerEntity = buyerLicense
    ? sameEntity(
        {
          name: row.company == null ? "" : String(row.company),
          regNo: row.credit_code == null ? null : String(row.credit_code),
        },
        { name: buyerLicense.orgName, regNo: buyerLicense.regNo },
      )
    : null;
  const licenseStale = Boolean(
    sameBuyerEntity === true &&
      buyerLicense?.hash &&
      supplierLicense?.hash &&
      buyerLicense.hash !== supplierLicense.hash,
  );

  return NextResponse.json({
    bound: true,
    linkStatus,
    // 行是 PORTAL_COLUMNS 的 30 个列名键，必须过视图才上网（旧写法直接发列名）；
    // hasPendingClaim 是派生键（非 supplier 列），由视图显式赋值。
    enterprise: supplierEnterpriseViewOf(row, hasPendingClaim),
    commodityNodes,
    industry: industryTagViewOf(industry),
    certificationNames,
    buyerLicense: buyerLicense ? { ...buyerLicense, sameEntity: sameBuyerEntity } : null,
    licenseStale,
  });
});

/** 已绑定：更新企业行可编辑列（已认证主体的身份三要素不可改写） */
export const PUT = withRoute(async (req) => {
  const auth = await requireUserKeyOrThrow(req);
  const ctx = getContext();
  const body = await parseJson(req, enterpriseBodySchema);

  const user = await ctx.user.usersRepo.findProfileById(auth.userId);
  const supplierId = user?.supplier_id ? Number(user.supplier_id) : 0;
  if (!supplierId) {
    routeError(400, EC_ENTERPRISE_NOT_BOUND, "尚未绑定企业，请先填写企业信息");
  }

  // 编辑闸口：已认证行不得把 company / credit_code 改成另一家公司（否则绕过审核把认证挪走）
  await assertVerifiedSubjectIdentityStable(ctx, supplierId, body as Record<string, unknown>);

  // 注册标识类型化（2026-11-18）：类型缺省 uscc，原文分级校验，归一号码由服务端算
  const putRegistration = registrationPatch(body);
  // 执照先校验再落库：文件归属、与采购方执照同主体（避免部分保存后才发现不合法）
  const beforeLicense = await ctx.supplier.directoryRepo.findFullById(supplierId);
  const licenseInput = "license_url" in body ? (body.license_url ? String(body.license_url) : null) : undefined;
  const resolvedLicense = licenseInput === undefined
    ? null
    : await resolveLicenseForSave(
        ctx,
        auth.userId,
        licenseInput,
        {
          name: String(body.company ?? beforeLicense?.company ?? ""),
          regNo: (body.credit_code ?? beforeLicense?.credit_code ?? null) as string | null,
        },
        beforeLicense?.license_url ? licenseFilenameFromUrl(String(beforeLicense.license_url)) : null,
      );
  await guardEnterpriseWrite(() =>
    ctx.supplier.directoryRepo.updateEnterprise(supplierId, {
      ...(body as Record<string, unknown>),
      ...(putRegistration ?? {}),
    }),
  );
  // 执照以保存为单一入口：仅当本次 body 显式携带 license_url 时协调（含移除）；
  // 2026-12-07 起换照即时生效（原「资质变更」先审后生效链路已下线）。
  if ("license_url" in body) {
    await reconcileLicense(ctx, ctx.supplier.directoryRepo, supplierId, auth.userId, resolvedLicense?.url ?? null);
    await ctx.dbPool
      .query("UPDATE supplier SET license_file_hash = ? WHERE id = ?", [resolvedLicense?.hash ?? null, supplierId])
      .catch(() => undefined);
  }
  // legacy 自愈：秒绑时代（2026-10-14 前）绑定的未认证行可能没有认领单，补建进审核队列。
  // 执照已在行上（认领单经 supplier JOIN 读图），不重写。
  const claimCreated = await ensurePendingClaim(ctx, auth.userId, supplierId, undefined);
  // 主营品目自报：仅在 body 显式携带 commodity_nodes 时替换 self_report 落点（服务端解析的 supplierId）。
  await persistSelfReportIfPresent(ctx, supplierId, body);
  // 所属行业自报（与品目独立：UGT-I 行业树）
  await persistIndustryIfPresent(ctx, supplierId, body);
  return NextResponse.json({ claimCreated });
});

/** 未绑定：新建企业行并绑定到当前用户；防重：credit_code 优先、其次公司名，已存在则直接绑定已有行不新建；
 *  账号侧排他：已绑定其他主体的账号一律拒绝（见 POST 内注释） */
export const POST = withRoute(async (req) => {
  const auth = await requireUserKeyOrThrow(req);
  const ctx = getContext();

  // V2（ADR-0004 取代 ADR-0001）：已建供应商资源库的账号也可绑定企业（两种身份不再互斥）。
  const repo = ctx.supplier.directoryRepo;
  const body = await parseJson(req, enterpriseBodySchema);

  const companyName = String(body.company || "").trim();
  if (!companyName) {
    routeError(400, EC_INVALID_PARAMS, "企业名称不能为空");
  }

  // ── 防重：已存在则绑定已有行，不新建 ──
  let existingId = 0;
  let existingVerified = false;
  // 注册标识类型化（2026-11-18）：防重键 = (类型, 归一号码)；旧客户端不带类型时按 uscc 处理
  const postRegistration = registrationPatch(body);
  const creditNorm = postRegistration?.credit_code_norm ?? "";
  if (creditNorm) {
    const byCredit = await repo.findByCreditCode(creditNorm, postRegistration!.credit_code_type);
    if (byCredit) {
      existingId = Number(byCredit.id);
      existingVerified = byCredit.info_review_status === "reviewed";
    }
  }
  if (!existingId) {
    const byCompany = await repo.findByCompanyBest(companyName);
    if (byCompany) {
      existingId = Number(byCompany.id);
      existingVerified = byCompany.info_review_status === "reviewed";
    }
  }

  // 已认证企业不秒绑：绑定权与归属需审核背书，返回 claimRequired 由前端引导走认领流程
  // （认领通过 → claim approved，后台据此完成注册 KPI「个人→企业」翻转）
  //
  // 账号侧换绑闸口先于 claimRequired：旧行为下「一账号一主体」只靠前端 bound ? PUT : POST
  // 隐式保证，直接 POST 会让已绑定账号再建一行 supplier 并静默挪走 users.supplier_id（把
  // 审核中的原主体抛下）；现在旧绑定未认证则先显式撤回，已认证则 400 并给出客服出口。
  const binding = await readCurrentBinding(ctx, auth.userId);
  await assertBindingAllowsSubject(ctx, auth.userId, binding, existingId, "certify");
  const isOwnBoundRow = !!binding && binding.supplierId === existingId;

  if (existingId && existingVerified && !isOwnBoundRow) {
    return NextResponse.json({ supplierId: existingId, claimRequired: true });
  }

  // 未认证主体的复用绑定同样受认领排他约束：已被他人认领/他人认领处理中的公司
  // 不能在这里直接绑走（与 POST /api/supplier-claims 同一口径）。
  // 自己已绑定的行属于重复保存资料，放行。
  if (existingId) {
    const ownership = await repo.getClaimOwnership(existingId, auth.userId);
    if (!ownership.selfBound && (ownership.boundByOther || ownership.claimPending)) {
      routeError(400, EC_ENTERPRISE_CLAIMED_BY_OTHER, "该公司已被其他账户认领，无法绑定");
    }
    // 统一认领口径（2026-10-14）：复用未认证行不再裸秒绑，改走认领单+临时绑定，
    // 后台人工审核（核验执照）通过才算真绑定。createClaimWithBinding 内部已含
    // 临时绑定与执照落库；已有有效认领单/已认证行时幂等回落为直接绑定，
    // 执照按保存口径协调（2026-12-07 起换照即时生效）。
    const hasLicenseInput = "license_url" in body;
    const beforeExisting = hasLicenseInput ? await repo.findFullById(existingId) : null;
    const resolvedLicense = hasLicenseInput
      ? await resolveLicenseForSave(
          ctx,
          auth.userId,
          body.license_url ? String(body.license_url) : null,
          {
            name: companyName,
            regNo: (postRegistration?.credit_code ?? body.credit_code ?? null) as string | null,
          },
          beforeExisting?.license_url ? licenseFilenameFromUrl(String(beforeExisting.license_url)) : null,
        )
      : null;
    const licenseUrl = resolvedLicense?.url;
    const claimCreated = await ensurePendingClaim(ctx, auth.userId, existingId, licenseUrl);
    if (!claimCreated) {
      await ctx.user.usersRepo.bindSupplier(auth.userId, existingId, "verified");
      if (hasLicenseInput) {
        await reconcileLicense(ctx, repo, existingId, auth.userId, resolvedLicense?.url ?? null);
      }
    }
    if (hasLicenseInput) {
      await ctx.dbPool
        .query("UPDATE supplier SET license_file_hash = ? WHERE id = ?", [resolvedLicense?.hash ?? null, existingId])
        .catch(() => undefined);
    }
    // 自有行重复保存：同 PUT 口径协调自报品目（仅 body 携键时）。
    await persistSelfReportIfPresent(ctx, existingId, body);
    await persistIndustryIfPresent(ctx, existingId, body);
    return NextResponse.json({ supplierId: existingId, reused: true, claimCreated });
  }

  // ── 新建：审核中 ──
  // 执照先校验再落库（可沿用同账号采购方执照，但必须是同一主体）
  const hasNewLicenseInput = "license_url" in body;
  const resolvedNewLicense = hasNewLicenseInput
    ? await resolveLicenseForSave(
        ctx,
        auth.userId,
        body.license_url ? String(body.license_url) : null,
        {
          name: companyName,
          regNo: (postRegistration?.credit_code ?? body.credit_code ?? null) as string | null,
        },
        null,
      )
    : null;
  const newId = await guardEnterpriseWrite(() => repo.insertEnterprise(
    { ...(body as Record<string, unknown>), ...(postRegistration ?? {}), company: companyName },
    { verify_status: "unverified", info_review_status: "unreviewed" },
  ));
  if (!newId) {
    routeError(500, EC_INTERNAL_ERROR, "企业信息创建失败");
  }

  // 统一认领口径：新建档案同样先立认领单+临时绑定，人工审核通过才算真绑定；
  // 本次上传的执照随 createClaimWithBinding 首次持久化到该行（上传时尚无 supplier_id）
  const licenseUrl = resolvedNewLicense?.url;
  await createClaimWithBinding(ctx, {
    userId: auth.userId,
    supplierId: newId,
    licenseUrl,
    expiresAt: claimExpiryFrom(licenseUrl),
  });
  if (hasNewLicenseInput) {
    await ctx.dbPool
      .query("UPDATE supplier SET license_file_hash = ? WHERE id = ?", [resolvedNewLicense?.hash ?? null, newId])
      .catch(() => undefined);
  }
  // 新建建档：本次勾选的自报品目随新行落库（仅 body 携键时）。
  await persistSelfReportIfPresent(ctx, newId, body);
  await persistIndustryIfPresent(ctx, newId, body);
  return NextResponse.json({ supplierId: newId, reused: false, claimCreated: true });
});
/**
 * /api/supplier-claims — 供应商认领
 *
 * POST   提交认领申请（需登录）
 * GET    查询当前用户对某供应商的认领状态（?supplier_id=xx）
 */
import { NextRequest, NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { checkRateLimit } from "@/lib/middleware/rateLimiter";
import { EC_INVALID_PARAMS, EC_INTERNAL_ERROR, EC_CLAIM_SUPPLIER_NOT_FOUND, EC_CLAIM_SELF_BOUND, EC_CLAIM_BOUND_BY_OTHER, EC_CLAIM_PENDING } from "@/shared/constants/api";
import { createClaimWithBinding } from "@/lib/services/supplier-claim";
import { assertBindingAllowsSubject, readCurrentBinding } from "@/lib/services/enterprise-binding";
import { LICENSE_URL_PREFIX, LICENSE_FILENAME_RE, licenseFilenameFromUrl } from "@/lib/services/file-upload";
import { buyerLicenseOfUser, licenseBelongsToUser, sameEntity, sha256OfLicenseFile } from "@/lib/services/license-sharing";
import { beijingDatetimeAfter, beijingDatetimeToMs } from "@/lib/utils/beijing-datetime";

/** POST — 提交认领申请 */
export const POST = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);

  const rl = checkRateLimit(req, { windowMs: 10 * 60_000, maxAttempts: 5 }, () => `claim:${auth.userId}`);
  if (rl) return rl;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }

  const supplierIdRaw = Number(body.supplier_id);
  const supplierId = Number.isFinite(supplierIdRaw) && supplierIdRaw > 0 ? supplierIdRaw : null;

  if (!supplierId) {
    routeError(400, EC_INVALID_PARAMS, "必须指定要认领的供应商");
  }

  // 执照可选：认领弹窗仅确认规则，执照在设置页限时上传（1 小时内保存即续期到审核窗口）
  // 前缀与文件名白名单一律取 file-upload 单一事实源，杜绝本地副本随 SSOT 漂移（P1-5）
  const rawLicense = typeof body.license_url === "string" ? body.license_url.trim() : "";
  const licensePrefix = `${LICENSE_URL_PREFIX}/`;
  const licenseUrl = rawLicense.startsWith(licensePrefix) && LICENSE_FILENAME_RE.test(rawLicense.slice(licensePrefix.length))
    ? rawLicense : "";

  const ctx = getContext();

  // 防重：检查该用户是否已对该供应商提交过认领
  try {
    const existing = await ctx.supplier.claimRepo.findByUserAndSupplier(auth.userId, supplierId);
    if (existing) {
      return NextResponse.json({
        success: true,
        id: existing.id,
        status: existing.status,
        message: existing.status === "approved" ? "您已认领该供应商" : "您已提交认领申请，请等待审核",
      });
    }
  } catch {
    // 查询失败不阻断
  }

  // 供应商必须存在：认领公司一律以 supplier 档案为准（company_name 不再落库）
  const supplier = await ctx.supplier.directoryRepo.findById(supplierId);
  if (!supplier) {
    routeError(400, EC_CLAIM_SUPPLIER_NOT_FOUND, "要认领的供应商不存在");
  }

  // 执照校验：必须是本账号上传的文件；若与同账号采购方执照同一文件，强校验同主体
  let licenseHash: string | null = null;
  if (licenseUrl) {
    const filename = licenseFilenameFromUrl(licenseUrl);
    if (!filename) routeError(400, EC_INVALID_PARAMS, "营业执照文件格式不正确，请重新上传");
    if (!licenseBelongsToUser(filename, auth.userId)) {
      routeError(400, EC_INVALID_PARAMS, "营业执照文件不属于当前账号，请重新上传");
    }
    const hash = await sha256OfLicenseFile(filename);
    if (!hash) routeError(400, EC_INVALID_PARAMS, "营业执照文件不存在，请重新上传");
    licenseHash = hash;
    const buyerLicense = await buyerLicenseOfUser(ctx.dbPool, auth.userId).catch(() => null);
    if (buyerLicense && buyerLicense.filename === filename) {
      const supplierRow = supplier as { company?: string | null; credit_code?: string | null };
      const entityOk = sameEntity(
        { name: supplierRow.company, regNo: supplierRow.credit_code },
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
  }

  // ── 账号侧换绑闸口（分状态）──
  // 下面的 ownership 只回答「这家主体归谁」，不回答「这个账号已经绑了谁」：
  // 已绑定 A 的账号去认领无人认领的 B 会一路放行，createClaimWithBinding 随即把
  // users.supplier_id 覆盖成 B——审核中的 A 被抛下、已认证的 A 被顶掉，且无入口换回。
  // 现在：A 未拿下认证 → 先显式撤回 A（解绑 + 作废旧 pending 认领）再认领 B；
  // A 已认证 → 400。目标恰为当前绑定行时放行，由下面的 selfBound 分支给「无需重复认领」文案。
  const binding = await readCurrentBinding(ctx, auth.userId);
  await assertBindingAllowsSubject(ctx, auth.userId, binding, supplierId, "claim");

  // ── 排他检查：已被认领的主体直接拒绝，不进入 7 天排他期 ──
  // 区分三种状态给准确文案：旧口径的「正在被认领中，请稍后再试」会误导用户以为
  // 等一等就能认领成功——归属一旦确定就是终态，重试无用。
  const ownership = await ctx.supplier.directoryRepo.getClaimOwnership(supplierId, auth.userId);
  if (ownership.selfBound) {
    routeError(400, EC_CLAIM_SELF_BOUND, "您已绑定该企业，无需重复认领");
  }
  if (ownership.boundByOther) {
    routeError(400, EC_CLAIM_BOUND_BY_OTHER, "该公司已被其他账户认领，无法重复认领");
  }
  if (ownership.claimPending) {
    routeError(400, EC_CLAIM_PENDING, "该公司已有认领申请正在处理中，暂不能重复认领");
  }

  // 双时钟：创建时 1 小时（限时上传执照）；执照在企业信息页保存成功后自动续期 7 天（审核窗口）
  // （到期串必须走北京墙钟：toISOString 直写 UTC 会让 1 小时时钟「出生即过期」，2026-11-11 事故）
  const expiresAtStr = beijingDatetimeAfter(60 * 60 * 1000);

  try {
    const result = await createClaimWithBinding(ctx, {
      userId: auth.userId,
      supplierId,
      licenseUrl,
      expiresAt: expiresAtStr,
    });
    if (licenseHash) {
      await ctx.dbPool
        .query("UPDATE supplier SET license_file_hash = ? WHERE id = ?", [licenseHash, supplierId])
        .catch(() => undefined);
    }

    return NextResponse.json({
      success: true, id: result.claimId, status: "pending",
      // expiresAt 与 GET 同形：Unix 毫秒（前端倒计时只认数字 ts，见 GET 内注释）
      expiresAt: beijingDatetimeToMs(result.expiresAt),
      message: "认领成功，请在 1 小时内前往企业信息页上传营业执照并保存，逾期将自动解绑",
    }, { status: 201 });
  } catch (err) {
    console.error("[supplier-claims POST]", err);
    routeError(500, EC_INTERNAL_ERROR, "认领申请提交失败");
  }
});

/** GET — 查询当前用户对某供应商的认领状态 */
export const GET = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  const { searchParams } = new URL(req.url);
  const supplierId = Number(searchParams.get("supplier_id") || "0");

  if (!supplierId) {
    routeError(400, EC_INVALID_PARAMS, "缺少 supplier_id 参数");
  }

  const ctx = getContext();
  try {
    const claim = await ctx.supplier.claimRepo.findByUserAndSupplier(auth.userId, supplierId);
    // 2xx 裸载荷：无认领记录即返回 null。这里曾手搭过一层 success/data 包装——
    // 它既不命中成功信封门禁，又与同资源 POST 的裸载荷不同形，属于第三种形状。
    // expiresAt 出口换算成 Unix 毫秒：2026-11-20 事故——墙钟串原样透传，前端
    // useClaimExpiry → getCountdown 只认数字 ts，Number(串)=NaN 被直接判
    // 「认领已过期」误报红横幅（库里 approved/verified 完好，纯属展示层说谎）。
    return NextResponse.json(
      claim
        ? {
            id: claim.id,
            status: claim.status,
            createdAt: claim.created_at,
            expiresAt: claim.expires_at ? beijingDatetimeToMs(claim.expires_at) : null,
          }
        : null,
    );
  } catch (err) {
    console.error("[supplier-claims GET]", err);
    routeError(500, EC_INTERNAL_ERROR, "查询认领状态失败");
  }
});

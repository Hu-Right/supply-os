/**
 * /api/procurement/buyer — 采购方主体（F01，七步流程第 1 步）
 *
 * @module app/api/procurement/buyer/route
 * @description GET = 我的采购主体（无则返回 null，前端引导补认证资料）；
 *              PUT = 创建/更新主体资料（一个账号一个主体，幂等 upsert；已核验主体
 *              改关键身份字段自动回落 pending 重新核验）。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError, RouteError } from "@/lib/middleware/route-handler";
import { EC_INTERNAL_ERROR, EC_INVALID_PARAMS } from "@/shared/constants/api";
import { getBuyerByUserId, upsertBuyer, listBuyerVerifications, type BuyerRow } from "@/lib/services/procurement/buyers";
import { buyerViewOf, buyerVerificationViewOf } from "@/lib/services/procurement/views";
import { buyerRiskFlags, findBuyerDuplicates } from "@/lib/services/procurement/buyer-compliance";
import { sameEntity, sha256OfLicenseFile, supplierLicenseOfUser, licenseBelongsToUser } from "@/lib/services/license-sharing";
import { licenseFilenameFromUrl } from "@/lib/services/file-upload";
import { missingBuyerFields, BUYER_REQUIRED_FIELD_LABELS_ZH } from "@/shared/constants/buyer-form";
import {
  DEFAULT_REGISTRATION_ID_TYPE,
  REGISTRATION_ID_ERROR_ZH,
  isRegistrationIdType,
  normalizeRegistrationId,
  validateRegistrationId,
} from "@/shared/constants/registration-id";

export const GET = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  try {
    const pool = getPool();
    const row = await getBuyerByUserId(pool, auth.userId);
    if (!row) {
      // 还没有采购主体：同账号若已有供应商执照，也返回给表单做「沿用」候选
      const supplierLicense = await supplierLicenseOfUser(pool, auth.userId).catch(() => null);
      return NextResponse.json({
        buyer: null,
        verifications: [],
        supplierLicense: supplierLicense
          ? {
              filename: supplierLicense.filename,
              url: supplierLicense.url,
              hash: supplierLicense.hash,
              company: supplierLicense.company,
              regNo: supplierLicense.creditCode,
              verifyStatus: supplierLicense.verifyStatus,
              sameEntity: null,
            }
          : null,
        licenseStale: false,
      });
    }
    const buyer = (row as unknown as BuyerRow) || null;
    /** 我的主体视图（含核验留痕、查重结果与风险提示，F01 可追溯） */
    const buyerViewOfMine = (
      b: BuyerRow,
      verifications: Awaited<ReturnType<typeof listBuyerVerifications>>,
      duplicates: Awaited<ReturnType<typeof findBuyerDuplicates>>,
      riskFlags: string[],
    ) => ({
      buyer: buyerViewOf(b),
      verifications: verifications.map(buyerVerificationViewOf),
      duplicates,
      riskFlags,
    });
    const verifications = await listBuyerVerifications(pool, Number(buyer.id));
    const duplicates = await findBuyerDuplicates(pool, {
      buyerId: Number(buyer.id),
      orgName: String(buyer.org_name ?? ""),
      regNo: buyer.reg_no,
      regNoType: buyer.reg_no_type,
      email: buyer.official_email,
      phone: buyer.official_phone,
    });
    // 营业执照共享：同账号已有供应商执照时返回，供表单「沿用」；只共享文件，不共享审核结论
    const supplierLicense = await supplierLicenseOfUser(pool, auth.userId).catch(() => null);
    const sameBuyerEntity = supplierLicense
      ? sameEntity(
          { name: buyer.org_name, regNo: buyer.reg_no },
          { name: supplierLicense.company, regNo: supplierLicense.creditCode },
        )
      : null;
    const licenseStale = Boolean(
      sameBuyerEntity === true &&
        buyer.license_file_hash &&
        supplierLicense?.hash &&
        buyer.license_file_hash !== supplierLicense.hash,
    );
    return NextResponse.json({
      ...buyerViewOfMine(buyer, verifications, duplicates, buyerRiskFlags(buyer)),
      supplierLicense: supplierLicense
        ? {
            filename: supplierLicense.filename,
            url: supplierLicense.url,
            hash: supplierLicense.hash,
            company: supplierLicense.company,
            regNo: supplierLicense.creditCode,
            verifyStatus: supplierLicense.verifyStatus,
            sameEntity: sameBuyerEntity,
          }
        : null,
      licenseStale,
    });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/buyer] load failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "加载采购主体失败，请稍后重试");
  }
});

export const PUT = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求体非法 JSON");
  }

  try {
    const pool = getPool();
    const existing = await getBuyerByUserId(pool, auth.userId);

    /** 未提交的字段沿用库内已有值（部分更新），显式提交空值则视为缺失 */
    const pick = (keys: string[], current: string | null | undefined): string => {
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(body, key)) {
          return String(body[key] ?? "").trim();
        }
      }
      return String(current ?? "").trim();
    };

    const orgName = pick(["orgName", "org_name"], existing?.org_name);
    const buyerRole = pick(["buyerRole", "buyer_role"], existing?.buyer_role);
    const country = pick(["country"], existing?.country);
    const regNo = pick(["regNo", "reg_no"], existing?.reg_no);
    // 注册标识类型化（2026-11-18）：缺省 uscc（旧客户端不带类型时保持原语义），
    // 香港/海外主体按所选类型放宽校验；归一号码仅服务端计算，用于查重索引。
    const regNoTypeRaw = pick(["regNoType", "reg_no_type"], existing?.reg_no_type);
    const regNoType = isRegistrationIdType(regNoTypeRaw) ? regNoTypeRaw : DEFAULT_REGISTRATION_ID_TYPE;
    const officialEmail = pick(["officialEmail", "official_email"], existing?.official_email);
    const authContactName = pick(["authContactName", "auth_contact_name"], existing?.auth_contact_name);
    const licenseKey = pick(["licenseFileKey", "license_file_key"], existing?.license_file_key);
    const agentAuthKey = pick(["agentAuthFileKey", "agent_auth_file_key"], existing?.agent_auth_file_key);

    // 营业执照：文件名必须是本账号上传的文件，hash 以服务端重算为准。
    // 若文件名与同账号供应商执照相同，视为「沿用」，强校验同主体（注册号优先，缺失比名称）。
    let finalLicenseKey = licenseKey ? (licenseFilenameFromUrl(licenseKey) ?? licenseKey) : "";
    let finalLicenseHash: string | null = existing?.license_file_hash ? String(existing.license_file_hash) : null;
    if (finalLicenseKey) {
      const unchanged = existing?.license_file_key === finalLicenseKey && Boolean(existing.license_file_hash);
      if (unchanged) {
        finalLicenseHash = String(existing!.license_file_hash);
      } else {
        if (!licenseBelongsToUser(finalLicenseKey, auth.userId)) {
          routeError(400, EC_INVALID_PARAMS, "执照文件不属于当前账号，请重新上传");
        }
        const computed = await sha256OfLicenseFile(finalLicenseKey);
        if (!computed) routeError(400, EC_INVALID_PARAMS, "执照文件不存在，请重新上传");
        finalLicenseHash = computed;
        const supplierLicense = await supplierLicenseOfUser(pool, auth.userId).catch(() => null);
        if (supplierLicense && supplierLicense.filename === finalLicenseKey) {
          const entityOk = sameEntity(
            { name: orgName, regNo },
            { name: supplierLicense.company, regNo: supplierLicense.creditCode },
          );
          if (!entityOk) {
            routeError(
              400,
              EC_INVALID_PARAMS,
              "该营业执照属于供应商身份的另一主体，不能沿用；请上传本主体的营业执照",
            );
          }
        }
      }
    }

    // 页面标 `*` 的字段每次保存都必须齐全；前端相同判定（shared/constants/buyer-form）
    const missing = missingBuyerFields({
      orgName,
      buyerRole,
      country,
      regNo,
      officialEmail,
      authContactName,
      hasLicense: Boolean(finalLicenseKey),
      hasAgentAuthDoc: Boolean(agentAuthKey),
    });
    if (missing.length > 0) {
      routeError(
        400,
        EC_INVALID_PARAMS,
        "请补全必填信息：" + missing.map((key) => BUYER_REQUIRED_FIELD_LABELS_ZH[key]).join("、"),
      );
    }

    // 号码格式按类型分级校验：USCC 严格 18 位，香港 BR/CR 与海外注册号/税号宽松；
    // 真伪仍由云境人工核验，这里只挡明显填错（如把公司名填进号码栏）。
    if (regNo) {
      const verdict = validateRegistrationId(regNoType, regNo);
      if (!verdict.ok) {
        routeError(400, EC_INVALID_PARAMS, REGISTRATION_ID_ERROR_ZH[verdict.code]);
      }
    }
    const regNoNorm = regNo ? normalizeRegistrationId(regNo) : null;

    const result = await upsertBuyer(pool, {
      userId: auth.userId,
      fields: {
        org_name: orgName,
        buyer_role: buyerRole || undefined,
        country: country || undefined,
        country_code: pick(["countryCode", "country_code"], existing?.country_code) || undefined,
        reg_no: regNo || undefined,
        reg_no_type: regNoType,
        reg_no_norm: regNoNorm,
        tax_no: body.taxNo,
        website: body.website,
        official_email: officialEmail || undefined,
        official_phone: body.officialPhone,
        external_rules: body.externalRules,
        ...(finalLicenseKey ? { license_file_key: finalLicenseKey, license_file_hash: finalLicenseHash } : {}),
        ...(body.agentAuthFileKey !== undefined ? { agent_auth_file_key: body.agentAuthFileKey } : {}),
        ...(body.agentAuthFileHash !== undefined ? { agent_auth_file_hash: body.agentAuthFileHash } : {}),
        ...(body.authContactName !== undefined ? { auth_contact_name: authContactName } : {}),
        ...(body.authContactPhone !== undefined ? { auth_contact_phone: body.authContactPhone } : {}),
        ...(body.authContactEmail !== undefined ? { auth_contact_email: body.authContactEmail } : {}),
      },
    });
    const row = await getBuyerByUserId(pool, auth.userId);
    /** 保存结果视图 */
    const buyerSavedViewOf = (b: BuyerRow | null) => ({
      buyerId: b ? Number(b.id) : result.buyerId,
      status: result.status,
      buyer: b ? buyerViewOf(b) : null,
    });
    return NextResponse.json(buyerSavedViewOf(row));
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/buyer] save failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "保存采购主体失败，请稍后重试");
  }
});

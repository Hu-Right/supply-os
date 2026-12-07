/**
 * 企业信息写入的编排辅助（认领 / 执照 / 行业 / 品目自报 / 强类型兜底）
 *
 * @module lib/services/enterprise/write-helpers
 * @description 从 /api/user/enterprise 路由拆出：注册标识补丁、执照协调与双时钟、
 *              认领单补建、行业与品目自报的「键在才写」协议。路由只做鉴权与响应组装。
 */
import { routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS } from "@/shared/constants/api";
import {
  DEFAULT_REGISTRATION_ID_TYPE,
  REGISTRATION_ID_ERROR_ZH,
  isRegistrationIdType,
  normalizeRegistrationId,
  validateRegistrationId,
  type RegistrationIdType,
} from "@/shared/constants/registration-id";
import { beijingDatetimeAfter } from "@/lib/utils/beijing-datetime";
import { createClaimWithBinding } from "@/lib/services/supplier-claim";
import { replaceSupplierSelfReport } from "@/lib/services/commodity/supplier-self-report";
import { saveSupplierIndustrySelfReport } from "@/lib/services/industry/supplier-industry";
import type { SupplierDirectoryRepo } from "@/lib/repos/suppliers";
import type { AppContext } from "@/lib/db/context";
import type { EnterpriseBody } from "./schema";
/** 注册标识写入补丁：类型缺省 uscc；原文按类型分级校验，归一号列仅服务端计算 */
export interface RegistrationPatch {
  credit_code?: string;
  credit_code_type: RegistrationIdType;
  credit_code_norm: string | null;
}

export function registrationPatch(
  body: EnterpriseBody,
): RegistrationPatch | null {
  const hasCode = body.credit_code !== undefined;
  const hasType = body.credit_code_type !== undefined;
  if (!hasCode && !hasType) return null; // 未触及注册标识 → 不动既有列

  const type: RegistrationIdType = hasType && isRegistrationIdType(body.credit_code_type)
    ? body.credit_code_type
    : DEFAULT_REGISTRATION_ID_TYPE;
  const raw = String(body.credit_code ?? "").trim();
  if (raw) {
    const verdict = validateRegistrationId(type, raw);
    if (!verdict.ok) routeError(400, EC_INVALID_PARAMS, REGISTRATION_ID_ERROR_ZH[verdict.code]);
    return { credit_code: raw, credit_code_type: type, credit_code_norm: normalizeRegistrationId(raw) };
  }
  // 显式清空：允许（前端必填，但直接 API 可清），归一列同步置空
  return { credit_code: "", credit_code_type: type, credit_code_norm: null };
}

/**
 * 所属行业自报：只在 body 显式携带 industry_code 时落库（空串=清空自报）。
 * 与品目自报同一「键在才写」的协议口径，避免未改行业的保存把管线结果冲掉。
 */
export async function persistIndustryIfPresent(
  ctx: AppContext,
  supplierId: number,
  body: EnterpriseBody,
): Promise<void> {
  if (!("industry_code" in body)) return;
  const code = String(body.industry_code ?? "").trim();
  const result = await saveSupplierIndustrySelfReport(ctx.dbPool, { supplierId, code: code || null });
  if (!result.ok) {
    if (result.reason === "invalid_code") {
      routeError(400, EC_INVALID_PARAMS, "行业码无效，请从候选行业里选择");
    }
    routeError(404, EC_INVALID_PARAMS, "企业不存在，无法保存行业");
  }
}

/**
 * 统一写入闸口：只有 body 显式携带 commodity_nodes 才对 self_report 落库，缺键保持原状
 * （与 license_url 同一「显式协议」口径；键在但值为空也照常落库，用于清空在服务端做兜底，只回 dropped）
 */
export async function persistSelfReportIfPresent(
  ctx: AppContext,
  supplierId: number,
  body: EnterpriseBody,
): Promise<void> {
  if (!("commodity_nodes" in body) || !body.commodity_nodes) return;
  const { stored, dropped } = await replaceSupplierSelfReport(ctx.dbPool, supplierId, body.commodity_nodes);
  if (dropped.length > 0) {
    console.warn(`[enterprise] 供应商 ${supplierId} 自报品目 ${dropped.length} 个码换不出节点被丢弃，样本 ${dropped.slice(0, 3).join("、")}（落库 ${stored.length} 个）`);
  }
}

/**
 * 以企业保存为单一入口协调营业执照：写入新 URL（null 清空）。
 * 仅当调用方显式传了 license_url（key 存在）时调用；未传则保持原状。
 * 2026-12-07 起换照即时生效：原「先审后生效」的 license_changes 审核链已下线，
 * 不再区分是否已认证，一律直接写 supplier.license_url。
 * 旧执照文件保留在 upload_files 中留档，不再删除（换掉后仍可回溯）。
 * 双时钟：本次为"写入非空执照"时，把该用户对此主体的 pending 认领从 1 小时限时上传期
 * 续期到 7 天管理员审核期。
 */
export async function reconcileLicense(
  ctx: AppContext,
  repo: SupplierDirectoryRepo,
  supplierId: number,
  userId: number,
  nextUrl: string | null,
): Promise<void> {
  const normalized = nextUrl && nextUrl.trim() ? nextUrl.trim() : null;
  const row = await repo.findFullById(supplierId);
  const oldUrl = row?.license_url ? String(row.license_url) : null;
  if ((oldUrl ?? null) === normalized) return;

  await repo.updateLicenseUrl(supplierId, normalized);
  if (normalized) {
    const reviewExpiresAt = beijingDatetimeAfter(7 * 24 * 60 * 60 * 1000);
    await ctx.supplier.claimRepo.extendPendingClaimExpiry(userId, supplierId, reviewExpiresAt);
  }
}

/** 双时钟：带执照提交 → 直接 7 天审核期；无执照 → 1 小时限时上传期（与企业页执照必填互为兜底）
 *  （到期串必须走北京墙钟：toISOString 直写 UTC 会让 1 小时时钟「出生即过期」，2026-11-11 事故） */
export function claimExpiryFrom(licenseUrl: string | undefined): string {
  return beijingDatetimeAfter(licenseUrl ? 7 * 24 * 60 * 60 * 1000 : 60 * 60 * 1000);
}

/** body 里的执照鉴权 URL：非空字符串才视为有执照（空串=未提供，交由双时钟兜底） */
export function normalizeLicenseUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const t = value.trim();
  return t || undefined;
}

/**
 * 统一认领口径（2026-10-14）：绑定必须落在认领单上，人工审核通过才算真绑定。
 * 已有有效认领（pending/approved，重复保存）幂等跳过。
 * 2026-11-11 批量核验口径：done 行同样建单——行的 done 只代表平台核验可展示
 * （批量核验/管理员建档/历史认领通过），用户认证必须持有自己的认领单，
 * 防止冒认已核验主体。返回是否新建了认领单；false 时调用方需自行补 bindSupplier。
 */
export async function ensurePendingClaim(
  ctx: AppContext,
  userId: number,
  supplierId: number,
  licenseUrl: string | undefined,
): Promise<boolean> {
  const existing = await ctx.supplier.claimRepo.findByUserAndSupplier(userId, supplierId).catch(() => null);
  if (existing) return false;
  const row = await ctx.supplier.directoryRepo.findFullById(supplierId);
  if (!row) return false;
  await createClaimWithBinding(ctx, {
    userId,
    supplierId,
    licenseUrl,
    expiresAt: claimExpiryFrom(licenseUrl),
  });
  return true;
}

/** 强类型列（DATE/DECIMAL）写入的 SQL 错误 → 400 可读提示，避免用户只看到“服务器内部错误” */
export const WRITE_FORMAT_ERRNO = new Set([
  "ER_TRUNCATED_WRONG_VALUE",
  "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD",
  "ER_WARN_DATA_OUT_OF_RANGE",
  "ER_DATA_TOO_LONG",
  "ER_BAD_NULL_ERROR",
  "ER_WRONG_VALUE",
]);

export async function guardEnterpriseWrite<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const code = String((err as { code?: unknown }).code ?? "");
    if (WRITE_FORMAT_ERRNO.has(code)) {
      routeError(400, EC_INVALID_PARAMS, "企业信息格式不正确：请检查成立日期、注册资本等字段后再保存");
    }
    throw err;
  }
}

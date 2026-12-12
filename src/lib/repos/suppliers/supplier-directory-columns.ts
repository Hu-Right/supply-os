/**
 * 供应商目录的列白名单（可编辑列 / 内部派生列 / 门户读列）
 *
 * @module lib/repos/suppliers/supplier-directory-columns
 * @description 从 supplier-directory.repo.ts 拆出：列契约的唯一事实源，
 *              供仓储与写库 helper 共用，避免两边各写一份白名单。
 */

/** 强类型可空列：空串必须转 NULL 写入，避免 STRICT 模式 ''→DATE/DECIMAL 报错 */
export const TYPED_NULLABLE_COLS = new Set<string>(["established_at", "registered_capital", "region_code"]);

/** 企业信息可编辑列白名单（与 supplier 最终表结构一致；certification 已移出） */
export const EDITABLE_COLUMNS = [
  "company", "country", "country_code", "region_code",
  "address", "contact", "position", "phone", "email",
  "website", "legal_rep",
  "established_at", "registered_capital", "credit_code", "credit_code_type",
  "products",
] as const;

/** 仅服务端派生写入、不对外下发（PORTAL_COLUMNS 不含）：注册标识归一号码 */
export const INTERNAL_WRITE_COLUMNS = ["credit_code_norm"] as const;

/**
 * 门户读列白名单 = 可编辑列 + 状态/展示列（id/verify_status/info_review_status/
 * data_quality_score/addtime/license_url/industry_code）。
 */
export const PORTAL_COLUMNS = [
  ...EDITABLE_COLUMNS,
  "id", "verify_status", "info_review_status",
  "data_quality_score", "addtime", "license_url",
  "industry_code",
] as const;


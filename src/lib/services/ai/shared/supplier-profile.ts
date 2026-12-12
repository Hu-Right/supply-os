/**
 * AI 下游共用的供应商画像取数（唯一出口）
 * Shared supplier-profile fetcher for AI downstream services
 *
 * @module lib/services/ai/shared/supplier-profile
 * @description ai-summary / ai-score / ai-match 共用的画像取数唯一出口。
 *              1) 走 `supplier_diagnosis`，按 (user_id, supplier_id) 唯一键命中；
 *              2) **直接读取现行 V3 诊断表单列**（`diagnosis-v3.ts` 单一事实源），
 *                 不再经过 legacy `diagnosis-dimensions.ts` 的旧 v2 列清单，
 *                 也不把旧字段别名成新字段；
 *              3) 诊断列与标签都来自 V3 SSOT，与资源库候选画像共用同一份列集，
 *                 保证“我自己”与“候选工厂”喂给模型的字段完全同口径。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { createHash } from "node:crypto";
import { DIAGNOSIS_V3_COLUMNS, DIAGNOSIS_V3_FORM_FIELDS } from "@/shared/constants/diagnosis-v3";
import { attachCertificationText } from "@/lib/repos/certification-text";
import { cityNameOf } from "@/lib/services/region-code";

/** 全字段均为字符串（NULL 归一为空串），故继承 Record<string, string>：
 *  prompt 模板与 ai-match 均按扁平字典接形，无需在调用点做双重强转。 */
export interface SupplierProfileForAi extends Record<string, string> {
  company: string;
  industry: string;
  products: string;
  certification: string;
  country: string;
  city: string;
  type: string;
  registered_capital: string;
  established_at: string;
  // ── V3 诊断 24 个表单列（未做诊断时全为空串）──
  target_markets: string;
  target_channels: string;
  compliance_governance: string;
  export_entity: string;
  finance_credit: string;
  technical_response: string;
  technical_differentiation: string;
  standard_adaptation: string;
  delivery_model: string;
  project_control: string;
  supply_assurance: string;
  quality_system: string;
  hse_record: string;
  service_sla: string;
  warranty_terms: string;
  cost_pricing: string;
  trade_terms: string;
  english_evidence_level: string;
  english_meeting_capability: string;
  international_visibility: string;
  local_presence: string;
  overseas_record: string;
  record_evidence: string;
  team_discipline: string;
}

const s = (v: unknown) => String(v ?? "");

export async function fetchSupplierProfile(
  pool: Pool,
  userId: number,
): Promise<SupplierProfileForAi | null> {
  const [userRows] = await pool.query(
    "SELECT supplier_id FROM users WHERE id = ? LIMIT 1",
    [userId],
  );
  const supplierId = Number((userRows as RowDataPacket[])[0]?.supplier_id || 0);
  if (!supplierId) return null;

  const [supRows] = await pool.query(
    `SELECT s.company, s.products, s.country, s.region_code,
            s.registered_capital, s.established_at,
            ${DIAGNOSIS_V3_COLUMNS.map((column) => `q.${column} AS ${column}`).join(", ")}
     FROM supplier s
     LEFT JOIN users u ON u.supplier_id = s.id
     LEFT JOIN supplier_diagnosis q ON q.supplier_id = s.id AND q.user_id = u.id
     WHERE s.id = ?
     LIMIT 1`,
    [supplierId],
  );
  const row = (supRows as RowDataPacket[])[0];
  if (!row) return null;
  // 证书文本由能力档案装配（supplier.certification 已于 2026-11-19 停写）
  await attachCertificationText(pool, [row]);

  const profile: Record<string, string> = {
    company: s(row.company),
    industry: "", // supplier.industry 自由文本列已于 2026-10-15 退役（AI 画像改由 products/certification 供词）
    products: s(row.products),
    certification: s(row.certification),
    country: s(row.country),
    city: cityNameOf(s(row.region_code)),
    registered_capital: s(row.registered_capital),
    established_at: s(row.established_at),
  };
  for (const column of DIAGNOSIS_V3_COLUMNS) profile[column] = s(row[column]);
  return profile as SupplierProfileForAi;
}

/** 诊断列的短标签（仅用于喂给模型的字段名，不参与界面 i18n）。
 *  评分与拆标摘要两个 prompt 共用这一份，避免同一字段在两份提示词里叫两个名字。 */
/**
 * 诊断字段的 prompt 标签：直接取 V3 表单题面（`labelZh`），不再维护一份
 * 「旧 v2 短标签 → 新字段」的映射。字段清单与标签都来自 `diagnosis-v3.ts` 单一事实源。
 */
export const DIAGNOSIS_AI_LABEL_ZH: Record<string, string> = Object.fromEntries(
  DIAGNOSIS_V3_FORM_FIELDS.map((field) => [field.column, field.labelZh]),
);

/**
 * 企业画像指纹（供 AI 摘要缓存失效）。
 *
 * 覆盖 `supplier` 基础字段 + 全部 V3 诊断表单列（`DIAGNOSIS_V3_COLUMNS`）的扁平值。
 * 键排序后序列化，保证同一份数据无论对象键顺序都得到同一个哈希；
 * 任一字段变化（改公司资料、重做诊断、能力档案证书变化）→ 指纹变化 → 旧摘要失效。
 * 未绑定供应商返回固定哈希，避免「无画像」与「空画像」被误判为同一版本。
 */
export function supplierProfileFingerprint(profile: SupplierProfileForAi | null): string {
  const canonical = profile
    ? Object.keys(profile)
        .sort()
        .map((key) => `${key}=${String(profile[key] ?? "")}`)
        .join("\n")
    : "no-supplier-profile";
  return createHash("sha256").update(canonical).digest("hex");
}

/** 从画像字典里挑出诊断列的有值项，供 prompt 组装与画像完整度判定共用 */
export function diagnosisItemsOf(profile: Record<string, unknown>): Array<[string, string]> {
  return DIAGNOSIS_V3_COLUMNS
    .map((column) => [column, String(profile[column] ?? "").trim()] as [string, string])
    .filter(([, value]) => value.length > 0);
}


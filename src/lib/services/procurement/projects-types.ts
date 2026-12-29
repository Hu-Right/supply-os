/**
 * 采购项目的契约层（类型 / 可编辑列 / 字段规范化）
 *
 * @module lib/services/procurement/projects-types
 * @description 从 projects.ts 拆出：ProjectRow、提交必填字段、可编辑列白名单与
 *              字段归一（snake/camel 双键）。纯数据与纯函数，不依赖数据库。
 */
import type { RowDataPacket } from "mysql2/promise";
import { serializeCertRequirements } from "@/shared/constants/procurement-cert-requirements";
import { serializeGuarantees } from "@/shared/constants/guarantees";
import { backboneNodeLevel } from "@/shared/constants/commodity-code";
import {
  PROCUREMENT_BACKGROUND_MAX_LENGTH,
  PROCUREMENT_USAGE_ENV_MAX_LENGTH,
} from "@/shared/constants/procurement-text-limits";
export interface ProjectRow extends RowDataPacket {
  id: number;
  reference: string;
  buyer_id: number;
  version_no: number;
  status: string;
  close_reason: string | null;
  title_zh: string;
  title_en: string | null;
  background: string | null;
  purpose: string;
  internal_project_no: string | null;
  object_types: string;
  /** 采购方式（迁移 063 重新引入，P0 仅 rfq） */
  method: string;
  usage_env: string | null;
  cert_requirements: string | null;
  incoterm_version: string | null;
  batch_delivery: number;
  batch_note: string | null;
  funding_source: string | null;
  contracting_mode: string | null;
  qty_tolerance: string | null;
  budget_amount: string | number | null;
  budget_currency: string;
  budget_public: number;
  max_price_amount: string | number | null;
  other_notes: string | null;
  delivery_country: string | null;
  delivery_country_code: string | null;
  delivery_city: string | null;
  delivery_address: string | null;
  deadline_date: string | null;
  install_needs: string | null;
  logistics_note: string | null;
  incoterm: string | null;
  incoterm_place: string | null;
  payment_terms: string | null;
  guarantees: string | null;
  guarantee_config: string | null;
  supplier_type: string;
  supplier_quals: string | null;
  quote_deadline_at: number | null;
  supplier_confirm_date: string | null;
  contract_date: string | null;
  compliance: string | null;
  authorize_publish: number;
  contact_disclosure: string;
  allow_partial_bid: number;
  max_award_lots: number | null;
  primary_ugt_code: string | null;
  /** 同一采购主体/主品目/截止时间的已有需求；本需求不再重复审核投影 */
  duplicate_of_project_id: number | null;
  requirement_verify: string;
  fund_verify: string;
  /** listPlaza LEFT JOIN 带出的主体核验态（仅广场/列表查询填充；单查 p.* 时无此列） */
  buyer_status?: string | null;
  submitted_at: number | null;
  published_at: number | null;
  created_at: number;
  updated_at: number;
}

export type SubmitMissingField =
  | "title"
  | "purpose"
  | "object_types"
  | "category"
  | "delivery_country"
  | "quote_deadline"
  | "authorize_publish"
  | "items"
  | "background"
  | "rfq_scope"
  | "deadline_passed"
  | "currency"
  | "max_price_over_budget";

export type ProcurementNarrativeField = "background" | "usage_env";

/** 只校验平台表单负责的两段长文本；其他 notice 文本不受此上限影响。 */
export function overlongProcurementNarrativeFields(
  fields: Partial<Record<ProcurementNarrativeField, unknown>>,
): ProcurementNarrativeField[] {
  const overlong: ProcurementNarrativeField[] = [];
  if (
    fields.background != null
    && String(fields.background).length > PROCUREMENT_BACKGROUND_MAX_LENGTH
  ) {
    overlong.push("background");
  }
  if (
    fields.usage_env != null
    && String(fields.usage_env).length > PROCUREMENT_USAGE_ENV_MAX_LENGTH
  ) {
    overlong.push("usage_env");
  }
  return overlong;
}

/**
 * 提交前必填校验（与 F02 页面 `*` 同口径）
 *
 * 页面上的必填项不能只靠前端：直接调 API 时也必须拦。
 * 品类以主品类码或任一明细的 ugt_code 为准。
 */
export function missingSubmitFields(
  row: Pick<
    ProjectRow,
    | "title_zh"
    | "purpose"
    | "object_types"
    | "primary_ugt_code"
    | "delivery_country"
    | "quote_deadline_at"
    | "authorize_publish"
    | "method"
    | "background"
    | "budget_currency"
    | "budget_amount"
    | "max_price_amount"
  >,
  items: Array<{
    name_zh?: string | null;
    ugt_code?: string | null;
    spec?: string | null;
    quantity?: number | string | null;
    qty_unit?: string | null;
  }>,
  now = Math.floor(Date.now() / 1000),
): SubmitMissingField[] {
  const missing: SubmitMissingField[] = [];
  if (!String(row.title_zh ?? "").trim()) missing.push("title");
  if (!String(row.background ?? "").trim()) missing.push("background");
  if (!String(row.purpose ?? "").trim()) missing.push("purpose");
  if (!String(row.object_types ?? "").trim()) missing.push("object_types");
  const selectedUgt = String(row.primary_ugt_code ?? "").trim()
    || String(items.find((it) => String(it.ugt_code ?? "").trim())?.ugt_code ?? "").trim();
  const categoryLevel = backboneNodeLevel(selectedUgt);
  if (categoryLevel < 1 || categoryLevel > 3) missing.push("category");
  const budgetAmount = row.budget_amount == null || row.budget_amount === "" ? null : Number(row.budget_amount);
  const maxPriceAmount = row.max_price_amount == null || row.max_price_amount === "" ? null : Number(row.max_price_amount);
  if (
    budgetAmount != null && Number.isFinite(budgetAmount)
    && maxPriceAmount != null && Number.isFinite(maxPriceAmount)
    && maxPriceAmount > budgetAmount
  ) {
    missing.push("max_price_over_budget");
  }
  if (!String(row.delivery_country ?? "").trim()) missing.push("delivery_country");
  if (!row.quote_deadline_at) missing.push("quote_deadline");
  if (Number(row.authorize_publish) !== 1) missing.push("authorize_publish");
  if (String(row.method ?? "") === "rfq") {
    const objectTypes = String(row.object_types ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    if (objectTypes.some((v) => !["goods", "service"].includes(v))) missing.push("rfq_scope");
    if (row.quote_deadline_at && Number(row.quote_deadline_at) <= now) missing.push("deadline_passed");
    if (!/^[A-Z]{3}$/.test(String(row.budget_currency ?? ""))) missing.push("currency");
  }
  return missing;
}

/** 主表可编辑列（创建/编辑共用；状态/核验/编号列不在此列） */
export const PROJECT_EDITABLE_COLUMNS = [
  "title_zh",
  "title_en",
  "background",
  "purpose",
  "internal_project_no",
  "object_types",
  "method",
  "primary_ugt_code",
  "usage_env",
  "cert_requirements",
  "incoterm_version",
  "batch_delivery",
  "batch_note",
  "funding_source",
  "contracting_mode",
  "qty_tolerance",
  "budget_amount",
  "budget_currency",
  "budget_public",
  "max_price_amount",
  "other_notes",
  "delivery_country",
  "delivery_country_code",
  "delivery_city",
  "delivery_address",
  "deadline_date",
  "install_needs",
  "logistics_note",
  "incoterm",
  "incoterm_place",
  "payment_terms",
  "guarantees",
  "guarantee_config",
  "supplier_type",
  "supplier_quals",
  "quote_deadline_at",
  "supplier_confirm_date",
  "contract_date",
  "compliance",
  "authorize_publish",
  "contact_disclosure",
  "allow_partial_bid",
  "max_award_lots",
] as const;

/**
 * 可编辑列的键索引：同时接受 snake_case（服务契约）与 camelCase（既有前端/外部调用）。
 * 2026-11-14 缺陷：向导按 camelCase 提交，updateProject 只遍历 snake 列名 →
 * 命中 0 列、静默返回 changed:0，标题/预算/交付/条款全部丢失。
 */
const PROJECT_COLUMN_BY_KEY: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const col of PROJECT_EDITABLE_COLUMNS) {
    map.set(col, col);
    map.set(col.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()), col);
  }
  return map;
})();

/** 列表型字段（F02 多选口）：数组统一 join 成逗号串 */
const PROJECT_LIST_COLUMNS = new Set(["object_types", "install_needs", "guarantees"]);

/** 把任意键名的入参规范成「列名 → 值」；无法识别的键（状态/核验列等）一律丢弃 */
export function normalizeProjectFields(
  fields: Record<string, unknown>,
): Partial<Record<(typeof PROJECT_EDITABLE_COLUMNS)[number], unknown>> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    const col = PROJECT_COLUMN_BY_KEY.get(key);
    if (!col || value === undefined) continue;
    if (col === "cert_requirements") {
      // 认证要求以 JSON 存；同时做裁剪/去空，避免把半成品写进库
      out[col] = serializeCertRequirements(value);
      continue;
    }
    if (col === "guarantee_config") {
      // 保函要求同样以 JSON 存；数组直接传参会被 mysql2 当多值/非法 JSON
      out[col] = serializeGuarantees(value);
      continue;
    }
    out[col] = PROJECT_LIST_COLUMNS.has(col) && Array.isArray(value) ? value.join(",") : value;
  }
  return out as Partial<Record<(typeof PROJECT_EDITABLE_COLUMNS)[number], unknown>>;
}

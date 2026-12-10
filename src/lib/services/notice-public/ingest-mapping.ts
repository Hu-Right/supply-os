/**
 * notice 主表写入映射（类型/状态码 / 列清单 / 行值映射）
 *
 * @module lib/services/notice-public/ingest-mapping
 * @description 从 ingest.ts 拆出：旧码 → 新枚举的映射表、JSON 数组解析、
 *              insert/update 列清单与 `noticeValues`。纯映射，不含数据库访问。
 */
import { toSimplified } from "../../utils/zh-convert";
import { sanitizeEpochSec } from "@/shared/utils/unixTs";

export const PROCUREMENT_TYPE: Record<string, number> = {
  ITB: 1, RESTRICTED: 2, RFQ: 3, RFP: 4, RFI: 5, EOI: 6, PQ: 7,
  COMPETITIVE: 8, DIRECT_CONTRACTING: 9, FRAMEWORK: 10, AUCTION: 11,
  DESIGN_CONTEST: 12, OTHER: 13,
};
export const DEADLINE_STATE: Record<string, number> = {
  unknown: 0, known: 1, placeholder: 2, typo_suspect: 3,
};
export const DEADLINE_TYPE: Record<string, number> = {
  unknown: 0, bid: 1, award: 2, info: 3, site_visit: 4,
};
export const TIMEZONE_SOURCE: Record<string, number> = {
  explicit: 1, date: 2, assumed_utc: 3,
};
export const REGISTRATION_LEVEL: Record<string, number> = {
  basic: 1, level1: 2, level2: 3, level3: 4, medium: 5, high: 6, standard: 7,
};

/**
 * 旧 `notice_type_code`（一列混装方式/阶段/品类）→ 新表三列。
 *
 * - `procurement_type`：采购方式（PROCUREMENT_TYPE）
 * - `notice_kind`：公告阶段（本表），只认阶段码；其余能识别为采购方式的落「招标公告」
 * - `procurement_category`：标的类别（下一张表）
 *
 * 为什么必须拆：`AWARD`/`CONTRACT_NOTICE` 是阶段不是方式，只看方式码会被压成「其他」；
 * 反过来 `SERVICES` 是品类，也不能当方式。三列语义正交，各填各的。
 */
export const NOTICE_KIND: Record<string, number> = {
  PIN: 1, GPN: 1, EOI: 1,   // 预告 / 意向
  PQ: 3, QUAL_SYSTEM: 3,    // 资格预审
  AMENDMENT: 4,             // 变更
  AWARD: 5,                 // 结果
  CONTRACT_NOTICE: 6,       // 合同
};
export const PROCUREMENT_CATEGORY: Record<string, number> = {
  SUPPLIES: 1, WORKS: 2, SERVICES: 3,
};

/** 旧码 → 公告阶段；阶段码直取，方式/品类码视为「招标公告」，「其他/空」保持未知 */
export function noticeKindOf(typeCode: string): number {
  if (NOTICE_KIND[typeCode]) return NOTICE_KIND[typeCode];
  const isMethod = !!PROCUREMENT_TYPE[typeCode] && typeCode !== "OTHER";
  const isCategory = !!PROCUREMENT_CATEGORY[typeCode];
  return isMethod || isCategory ? 2 : 0;
}

export function parseJsonArray(v: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(v)) return v as Array<Record<string, unknown>>;
  if (typeof v === "string" && v.trim()) {
    try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; }
  }
  return [];
}

export function codeLevel(code: string): number {
  const digits = code.replace(/^UGT-/, "").replace(/\D/g, "");
  return Math.max(1, Math.ceil(digits.length / 2));
}

export interface PreparedNotice {
  oldId: number;
  byCol: Map<string, unknown>;
}

export const NOTICE_INSERT_COLS = [
  "source_notice_id", "source_url", "title_orig", "content_orig", "title_zh", "content_zh",
  "published_at", "published_precision", "deadline_at", "deadline_precision",
  "deadline_state", "deadline_type", "deadline_timezone", "timezone_source",
  "country_code", "country_codes", "buyer_id", "buyer_name_raw", "buyer_name_zh",
  "procurement_type", "procurement_category", "notice_kind", "platform_id",
  "amount_value", "amount_currency", "contacts", "industry_code",
  "registration_level", "is_opportunity", "lifecycle", "visibility", "entry_source",
  "first_fetched_at", "last_fetched_at", "source_updated_at",
] as const;

export const NOTICE_UPDATE_COLS = [
  "source_notice_id", "source_url", "title_orig", "content_orig",
  "published_at", "deadline_at", "deadline_state", "deadline_type",
  "deadline_timezone", "timezone_source", "country_code", "country_codes",
  "buyer_id", "buyer_name_raw", "buyer_name_zh", "procurement_type",
  "procurement_category", "notice_kind",
  "amount_value", "amount_currency", "contacts", "industry_code",
  "registration_level", "is_opportunity", "lifecycle", "visibility",
  "last_fetched_at", "source_updated_at",
] as const;

export function noticeValues(prepared: PreparedNotice, platformId: number): Record<string, unknown> {
  const c = prepared.byCol;
  const sourceNoticeId = String(c.get("notice_id") ?? "").trim().slice(0, 100);
  const sourceUrl = String(c.get("source_url") ?? "").trim().slice(0, 1024);
  const titleOrig = String(c.get("title") ?? "").trim().slice(0, 500);
  // 源站声明的更新时间：必须过合法区间（2000~2100），脏值（如 YYYYMMDDHHMMSS 形态）一律丢弃写 NULL。
  // 契约 notice-v03-write-contract.md 明确「禁止用脏 update_time」。
  const sourceUpdatedAt = sanitizeEpochSec(c.get("updated_at")) || null;
  // `first_fetched_at` = 我们首次把这条公告写进 notice 的时刻（不是源站时间）。
  // 2026-12-09 起与采集器（data_collection/pipeline/projection.py）、平台自建单
  // （procurement/projection.ts）统一为「入库时刻」，源站的更新时间改记 `source_updated_at`。
  // 原因：三处写入方混用「源站时间/发布时间/采集时间」会让 /api/notices/stats 的
  // todayNew（读 first_fetched_at）变成一个含义不明的并集。
  const nowSec = Math.floor(Date.now() / 1000);
  const typeCode = String(c.get("notice_type_code") ?? "").trim().toUpperCase();
  return {
    source_notice_id: sourceNoticeId,
    source_url: sourceUrl,
    title_orig: titleOrig,
    content_orig: c.get("description") ?? null,
    title_zh: toSimplified(String(c.get("title_cn") ?? "")) || null,
    content_zh: toSimplified(String(c.get("description_cn") ?? "")) || null,
    published_at: c.get("published_ts") ?? null,
    published_precision: 0,
    deadline_at: c.get("deadline_ts") ?? null,
    deadline_precision: 0,
    deadline_state: DEADLINE_STATE[String(c.get("deadline_state") ?? "unknown")] ?? 0,
    deadline_type: DEADLINE_TYPE[String(c.get("deadline_type") ?? "unknown")] ?? 0,
    deadline_timezone: c.get("deadline_timezone") ?? null,
    timezone_source: TIMEZONE_SOURCE[String(c.get("timezone_source") ?? "")] ?? 0,
    country_code: c.get("country_code") ?? null,
    country_codes: c.get("country_codes") ?? null,
    buyer_id: c.get("buyer_id") ?? null,
    buyer_name_raw: c.get("buyer_name") ?? null,
    buyer_name_zh: c.get("buyer_name_cn") ?? null,
    procurement_type: PROCUREMENT_TYPE[typeCode] ?? 0,
    procurement_category: PROCUREMENT_CATEGORY[typeCode] ?? 0,
    notice_kind: noticeKindOf(typeCode),
    platform_id: platformId,
    amount_value: c.get("estimated_value") ?? null,
    amount_currency: c.get("currency_code") ?? null,
    contacts: c.get("contacts") ?? null,
    industry_code: c.get("industry") ?? null,
    registration_level: REGISTRATION_LEVEL[String(c.get("registration_level") ?? "")] ?? 0,
    is_opportunity: Number(c.get("is_opportunity") ?? 0) ? 1 : 0,
    lifecycle: 1,
    visibility: 1,
    entry_source: 1,
    first_fetched_at: nowSec,
    last_fetched_at: nowSec,
    source_updated_at: sourceUpdatedAt,
  };
}

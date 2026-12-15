/**
 * notice 主表写入映射（类型/状态码 / 列清单 / 行值映射）
 *
 * @module lib/services/notice-public/ingest-mapping
 * @description 从 ingest.ts 拆出：旧码 → 新枚举的映射表、JSON 数组解析、
 *              insert/update 列清单与 `noticeValues`。纯映射，不含数据库访问。
 */
import { isConvertibleChinese, toSimplified } from "../../utils/zh-convert";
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

/** 简体转换跳过的国家：日/韩纯汉字文本被 t2s 处理会改字形（岡→冈、鉄→铁） */
const JP_KR_CODES = new Set(["JP", "KR"]);

/**
 * 中文文本繁转简（2026-12-10 数据质量口径）：台/港/澳等中文原文公告以繁体采集，
 * 统一在入库映射层繁转简（OpenCC t2s，对简体幂等），所有展示面无需转换逻辑即是简体，
 * 重复采集也不会回退。JP/KR 纯汉字文本按国家代码跳过；非中文原样返回。
 */
export function toSimplifiedZh(text: string, countryCode: string): string {
  if (!text || !isConvertibleChinese(text)) return text;
  if (JP_KR_CODES.has(countryCode.trim().toUpperCase())) return text;
  return toSimplified(text);
}

/**
 * 中文原文的简体值；非中文原文（含假名/谚文，或 JP/KR 纯汉字）返回空串。
 * 用于「中文列缺失时从原文兜底填充」——保证中文列永远不会被塞入外文/日韩文原文。
 */
export function simplifiedChineseText(text: string, countryCode: string): string {
  if (!text || !isConvertibleChinese(text)) return "";
  if (JP_KR_CODES.has(countryCode.trim().toUpperCase())) return "";
  return toSimplified(text);
}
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

/**
 * 水位可安全推进的 id 前缀。
 *
 * ingest 按 `bid_notices.id` 升序处理，而水位只会被「最大的已处理 id」覆盖；
 * 一旦某批落库失败，把水位推过它就等于**永久跳过**这批公告（选行只取 `id > 水位`）。
 * 因此失败时水位只能停在「全部成功」的那段连续前缀上，失败的 id 与它之后的全部留给下一轮重试。
 *
 * @param processed 本轮已处理（升序）的源行 id
 * @param failed 本轮落库失败的源行 id
 */
export function watermarkPrefix(processed: readonly number[], failed: readonly number[]): number[] {
  if (failed.length === 0) return [...processed];
  const cutoff = Math.min(...failed);
  return processed.filter((id) => id < cutoff);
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

/**
 * 重抓时覆盖的「源侧 + 归一」列。
 *
 * 注意：`is_opportunity`（商机=精选）不在此列。它只有两路来源：
 *   1. 新公告入库时按旧商机关系 converted_opp_id 种值（见 NOTICE_INSERT_COLS）；
 *   2. 入库后由云端写入——结构化抽取确认置 1、后台公告管理商机/精选开关或删除生效批次改 0/1。
 * 内网源行每次更新都会触发本文件的 UPSERT，若把 is_opportunity 放进 UPDATE 列表，
 * 云端已确认的商机就会被源侧旧关系重新算成 0/1，人为商机标记也会被冲掉。
 */
export const NOTICE_UPDATE_COLS = [
  "source_notice_id", "source_url", "title_orig", "content_orig",
  "published_at", "deadline_at", "deadline_state", "deadline_type",
  "deadline_timezone", "timezone_source", "country_code", "country_codes",
  "buyer_id", "buyer_name_raw", "buyer_name_zh", "procurement_type",
  "procurement_category", "notice_kind",
  "amount_value", "amount_currency", "contacts", "industry_code",
  "registration_level", "lifecycle", "visibility",
  "last_fetched_at", "source_updated_at",
] as const;

export function noticeValues(prepared: PreparedNotice, platformId: number): Record<string, unknown> {
  const c = prepared.byCol;
  const sourceNoticeId = String(c.get("notice_id") ?? "").trim().slice(0, 100);
  const sourceUrl = String(c.get("source_url") ?? "").trim().slice(0, 1024);
  // 中文文本入库即转简体（2026-12-10 数据质量口径）：台/港/澳等中文原文公告以繁体采集，
  // 统一在入库映射层繁转简（OpenCC t2s，对简体幂等），所有展示面无需转换逻辑即是简体，
  // 重复采集也不会回退。JP/KR 纯汉字标题会被 t2s 改字形（岡→冈、鉄→铁），按国家代码跳过。
  const countryCode = String(c.get("country_code") ?? "");
  const zh = (text: string): string => toSimplifiedZh(text, countryCode);
  const titleOrig = zh(String(c.get("title") ?? "").trim()).slice(0, 500);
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
    content_orig: zh(String(c.get("description") ?? "")) || null,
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
    buyer_name_raw: zh(String(c.get("buyer_name") ?? "")) || null,
    // 中文名缺失时从中文原文兜底（英文等外文原文不塞中文列，交给译名作业）
    buyer_name_zh: zh(String(c.get("buyer_name_cn") ?? "")) ||
      simplifiedChineseText(String(c.get("buyer_name") ?? ""), countryCode) || null,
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

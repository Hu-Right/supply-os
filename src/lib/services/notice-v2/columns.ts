/**
 * 新主表 notice 卡片列的共用 SQL 片段
 *
 * @module lib/services/notice-v2/columns
 * @description 首页三栏与 v2 列表共用同一份字段/谓词，避免两处口径漂移。
 */
import "server-only";

export type NoticeV2ColumnKind = "opportunity" | "rfq";

export const NOTICE_ACTIVE =
  "(n.lifecycle = 1 AND n.visibility = 1 AND (n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP()))";

export const COLUMN_WHERE: Record<NoticeV2ColumnKind, string> = {
  opportunity: "n.is_opportunity = 1",
  rfq: "n.procurement_type = 3",
};

/** 卡片字段（新列直出，camelCase 供前端契约） */
export const NOTICE_CARD_SELECT = `
  n.id AS id,
  n.source_notice_id AS sourceNoticeId,
  n.title_orig AS titleOrig,
  n.procurement_type AS procurementType,
  n.country_code AS countryCode,
  n.buyer_name_raw AS buyerNameRaw,
  n.buyer_name_zh AS buyerNameZh,
  n.deadline_at AS deadlineAt,
  n.deadline_type AS deadlineType,
  n.deadline_precision AS deadlinePrecision,
  n.deadline_timezone AS deadlineTimezone,
  n.timezone_source AS timezoneSource,
  n.amount_value AS amountValue,
  n.amount_currency AS amountCurrency
`;

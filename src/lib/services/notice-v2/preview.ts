/**
 * 锁定态公告预览（轻量 notice + platform 查询）
 *
 * @module lib/services/notice-v2/preview
 * @description 只服务 `/api/notices/[id]/preview`：返回锁定态允许公开的卡片字段。
 *              与详情 DTO 的区别是**不查子表、不取正文**——预览只需要 `notice` 一行，
 *              原先复用 `getNoticeDetailDto` 会白跑 `notice_doc` / `notice_item` /
 *               `notice_requirement` / `notice_time_point` 四个子查询，并把整段正文取回后丢弃。
 *
 *              付费边界不变：正文、联系人、附件、来源 URL 一律不返回。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { NoticeCardDto } from "@/types/notice-api";

interface PreviewRow extends RowDataPacket {
  id: number;
  sourceNoticeId: string;
  buyerReference: string | null;
  titleOrig: string;
  titleZh: string | null;
  procurementType: number;
  countryCode: string | null;
  buyerNameRaw: string | null;
  buyerNameZh: string | null;
  amountValue: string | null;
  amountCurrency: string | null;
  deadlineAt: number | null;
  deadlinePrecision: number;
  deadlineState: number;
  deadlineType: number;
  deadlineTimezone: string | null;
  timezoneSource: number;
  publishedAt: number | null;
  isOpportunity: number;
  platformName: string | null;
}

const asNullableString = (v: unknown): string | null =>
  v === null || v === undefined ? null : String(v);

const asNullableNumber = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

export async function noticePreviewViewOf(
  pool: Pool,
  id: number,
): Promise<NoticeCardDto | null> {
  const [rows] = await pool.query<PreviewRow[]>(
    `SELECT n.id AS id,
            n.source_notice_id AS sourceNoticeId,
            n.buyer_reference AS buyerReference,
            n.title_orig AS titleOrig,
            n.title_zh AS titleZh,
            n.procurement_type AS procurementType,
            n.country_code AS countryCode,
            n.buyer_name_raw AS buyerNameRaw,
            n.buyer_name_zh AS buyerNameZh,
            n.amount_value AS amountValue,
            n.amount_currency AS amountCurrency,
            n.deadline_at AS deadlineAt,
            n.deadline_precision AS deadlinePrecision,
            n.deadline_state AS deadlineState,
            n.deadline_type AS deadlineType,
            n.deadline_timezone AS deadlineTimezone,
            n.timezone_source AS timezoneSource,
            n.published_at AS publishedAt,
            n.is_opportunity AS isOpportunity,
            COALESCE(pl.name_cn, pl.name_zh, pl.code) AS platformName
       FROM notice n
       LEFT JOIN platform pl ON pl.id = n.platform_id
      WHERE n.id = ? LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;

  return {
    id: Number(row.id),
    sourceNoticeId: String(row.sourceNoticeId || ""),
    buyerReference: asNullableString(row.buyerReference),
    titleOrig: String(row.titleOrig || ""),
    titleZh: asNullableString(row.titleZh),
    procurementType: Number(row.procurementType) || 0,
    countryCode: asNullableString(row.countryCode),
    buyerNameRaw: asNullableString(row.buyerNameRaw),
    buyerNameZh: asNullableString(row.buyerNameZh),
    amountValue: asNullableString(row.amountValue),
    amountCurrency: asNullableString(row.amountCurrency),
    deadlineAt: asNullableNumber(row.deadlineAt),
    deadlinePrecision: Number(row.deadlinePrecision) || 0,
    deadlineState: Number(row.deadlineState) || 0,
    deadlineType: Number(row.deadlineType) || 0,
    deadlineTimezone: asNullableString(row.deadlineTimezone),
    timezoneSource: Number(row.timezoneSource) || 0,
    publishedAt: asNullableNumber(row.publishedAt),
    isOpportunity: Boolean(row.isOpportunity),
    platformName: asNullableString(row.platformName),
    attachments: [],
    contacts: null,
  };
}

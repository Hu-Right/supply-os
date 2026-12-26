/**
 * SEO 详情页取数（新主表 notice）
 *
 * @module lib/services/notice-v2/seo
 * @description 2026-12-03 切新主表：`/procurement/notice/[id]` 的 id 语义统一为 `notice.id`
 *              （此前是旧服务表 `notice_pk`，与列表/分享链接的新 id 不一致，导致 404/串号）。
 *              返回仍是旧 `NoticeSeoRow` 命名（title / agency / deadline_state …），
 *              让页面渲染逻辑零改动；新枚举在这里转回旧字符串。
 *
 *              [2026-12-05] 正文改为**取全文、不在 SQL 截断**。
 *              原来 SQL 与展示层各截 300 字，形成两道闸：SQL 那道是硬切（常切在词/句中间），
 *              展示层那道才做句末收敛。现在只保留展示层一道闸（`buildNoticeTeaser`），
 *              好处是「显示多少字」只有一个决定点，将来放开到全文只改一个数字。
 *              代价是单条查询多传一段 longtext——主键查询，可忽略。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  NOTICE_DEADLINE_STATE_LABELS,
  NOTICE_DEADLINE_TYPE_LABELS,
  NOTICE_TIMEZONE_SOURCE_LABELS,
  noticeTypeCodeFromNumbers,
} from "@/shared/utils/notice-v2";
import { NOTICE_LASTMOD_EXPR } from "@/lib/services/seo/indexable";

/** 与 SEO 页既有 `NoticeSeoRow` 同形（字段名沿用旧列名，值为新主表映射结果） */
export interface NoticeSeoRowV2 {
  id: number;
  notice_id: string;
  reference: string | null;
  title: string;
  title_cn: string | null;
  notice_type: string;
  agency: string | null;
  agency_full: string | null;
  buyer_id: number | string | null;
  country_code: string | null;
  deadline: string | null;
  deadline_ts: number | null;
  deadline_state: string;
  deadline_type: string;
  effective_ts: number | null;
  deadline_timezone: string | null;
  timezone_source: string | null;
  estimated_value: string | null;
  industry: string | null;
  published_date: string | null;
  published_ts: number | null;
  /** 最近一次有依据的内容变更（首次上架/源站声明修改/已应用变更），不是例行抓取时间 */
  content_updated_at: number | null;
  description: string | null;
  description_cn: string | null;
  /**
   * 正文是否被截断。2026-12-05 起恒为 0：SQL 不再截断，改由展示层的
   * `buildNoticeTeaser` 按 `src.length > limit` 自行判断。字段保留只为
   * 不扩散类型改动，勿再依赖。
   */
  description_truncated: number;
}

interface RawRow extends RowDataPacket {
  id: number;
  notice_id: string;
  reference: string | null;
  title: string;
  title_cn: string | null;
  notice_kind: number;
  procurement_type: number;
  procurement_category: number;
  agency: string | null;
  agency_full: string | null;
  buyer_id: number | string | null;
  country_code: string | null;
  deadline_ts: number | null;
  deadline_state: number;
  deadline_type: number;
  effective_ts: number | null;
  deadline_timezone: string | null;
  timezone_source: number;
  estimated_value: string | null;
  industry: string | null;
  published_date: string | null;
  published_ts: number | null;
  content_updated_at: number | null;
  description: string | null;
  description_cn: string | null;
  description_truncated: number;
}
/**
 * 按 `notice.id` 取 SEO 详情行。
 * 只读 notice（可见性 public），不 JOIN 子表：公开页只渲染公开字段集。
 */
export async function findSeoNotice(pool: Pool, id: number): Promise<NoticeSeoRowV2 | null> {
  const [rows] = await pool.query<RawRow[]>(
    `SELECT n.id AS id,
            n.source_notice_id AS notice_id,
            n.buyer_reference AS reference,
            n.title_orig AS title,
            n.title_zh AS title_cn,
            n.notice_kind AS notice_kind,
            n.procurement_type AS procurement_type,
            n.procurement_category AS procurement_category,
            n.buyer_name_zh AS agency,
            n.buyer_name_raw AS agency_full,
            n.buyer_id AS buyer_id,
            n.country_code AS country_code,
            n.deadline_at AS deadline_ts,
            n.deadline_state AS deadline_state,
            n.deadline_type AS deadline_type,
            n.deadline_at AS effective_ts,
            n.deadline_timezone AS deadline_timezone,
            n.timezone_source AS timezone_source,
            n.amount_value AS estimated_value,
            n.industry_code AS industry,
            CASE WHEN n.published_at > 0
                 THEN DATE_FORMAT(DATE_ADD(FROM_UNIXTIME(n.published_at), INTERVAL 8 HOUR), '%Y-%m-%d')
            END AS published_date,
            n.published_at AS published_ts,
            ${NOTICE_LASTMOD_EXPR} AS content_updated_at,
            n.content_orig AS description,
            n.content_zh AS description_cn,
            0 AS description_truncated
       FROM notice n
      WHERE n.id = ? AND n.visibility = 1
      LIMIT 1`,
    [id]
  );
  const row = rows[0];
  if (!row) return null;

  return {
    id: Number(row.id),
    notice_id: String(row.notice_id ?? ""),
    reference: row.reference ?? null,
    title: String(row.title ?? ""),
    title_cn: row.title_cn ?? null,
    notice_type: noticeTypeCodeFromNumbers(
      row.notice_kind,
      row.procurement_type,
      row.procurement_category
    ),
    agency: row.agency ?? null,
    agency_full: row.agency_full ?? null,
    buyer_id: row.buyer_id ?? null,
    country_code: row.country_code ?? null,
    deadline: null,
    deadline_ts: row.deadline_ts == null ? null : Number(row.deadline_ts),
    deadline_state: NOTICE_DEADLINE_STATE_LABELS[Number(row.deadline_state)] ?? "unknown",
    deadline_type: NOTICE_DEADLINE_TYPE_LABELS[Number(row.deadline_type)] ?? "unknown",
    effective_ts: row.effective_ts == null ? null : Number(row.effective_ts),
    deadline_timezone: row.deadline_timezone ?? null,
    timezone_source: NOTICE_TIMEZONE_SOURCE_LABELS[Number(row.timezone_source)] ?? null,
    estimated_value: row.estimated_value == null ? null : String(row.estimated_value),
    industry: row.industry ?? null,
    published_date: row.published_date ?? null,
    published_ts: row.published_ts == null ? null : Number(row.published_ts),
    content_updated_at: row.content_updated_at == null ? null : Number(row.content_updated_at),
    description: row.description ?? null,
    description_cn: row.description_cn ?? null,
    description_truncated: Number(row.description_truncated) || 0,
  };
}

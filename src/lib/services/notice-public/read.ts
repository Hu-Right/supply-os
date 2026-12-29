/**
 * 公告详情读取（新主表 notice）
 *
 * @module lib/services/notice-public/read
 * @description 2026-12-03 切新主表：`notice.id` 即详情主键，字段按现有
 *              详情 UI 的列名别名输出，页面/组件不改。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

export async function findPublicDetail(pool: Pool, noticeId: number): Promise<RowDataPacket | null> {
  const [rows] = (await pool.query(
    `SELECT n.id AS notice_pk,
            n.source_notice_id AS notice_id,
            n.entry_source, n.rfq_status,
            n.source_url,
            n.buyer_reference AS reference,
            n.title_orig AS title,
            n.title_zh AS title_cn,
            n.title_en,
            n.content_orig AS description,
            n.content_zh AS description_cn,
            n.content_en AS description_en,
            CASE
              WHEN LENGTH(COALESCE(n.content_orig,'')) >= 500 THEN 'substantive'
              WHEN LENGTH(COALESCE(n.content_orig,'')) >= 100 THEN 'thin'
              WHEN LENGTH(COALESCE(n.content_orig,'')) > 0 THEN 'echo'
              ELSE 'empty'
            END AS content_level,
            n.industry_code AS industry,
            n.published_at AS published_ts,
            n.deadline_at AS deadline_ts,
            CASE n.deadline_state
              WHEN 1 THEN 'known' WHEN 2 THEN 'placeholder' WHEN 3 THEN 'typo_suspect'
              ELSE 'unknown' END AS deadline_state,
            CASE n.deadline_type
              WHEN 1 THEN 'bid' WHEN 2 THEN 'award' WHEN 3 THEN 'info' WHEN 4 THEN 'site_visit'
              ELSE 'unknown' END AS deadline_type,
            n.deadline_timezone,
            CASE n.timezone_source
              WHEN 1 THEN 'explicit' WHEN 2 THEN 'date' WHEN 3 THEN 'assumed_utc'
              ELSE NULL END AS timezone_source,
            n.country_code,
            n.country_codes,
            CASE n.procurement_type
              WHEN 1 THEN 'ITB' WHEN 2 THEN 'RESTRICTED' WHEN 3 THEN 'RFQ' WHEN 4 THEN 'RFP'
              WHEN 5 THEN 'RFI' WHEN 6 THEN 'EOI' WHEN 7 THEN 'PQ' WHEN 8 THEN 'COMPETITIVE'
              WHEN 9 THEN 'DIRECT_CONTRACTING' WHEN 10 THEN 'FRAMEWORK' WHEN 11 THEN 'AUCTION'
              WHEN 12 THEN 'DESIGN_CONTEST' WHEN 13 THEN 'OTHER' ELSE NULL
            END AS notice_type_code,
            pl.name_cn AS platform_name,
            n.buyer_id,
            n.buyer_name_raw AS buyer_name,
            n.buyer_name_zh AS buyer_name_cn,
            n.amount_value AS estimated_value,
            n.amount_currency AS currency_code,
            n.contacts,
            (SELECT JSON_ARRAYAGG(JSON_OBJECT('name', d.name, 'url', d.source_url, 'type', d.mime))
               FROM notice_doc d WHERE d.notice_id = n.id) AS attachments,
            JSON_ARRAY() AS external_links,
            CASE n.registration_level
              WHEN 1 THEN 'basic' WHEN 2 THEN 'level1' WHEN 3 THEN 'level2' WHEN 4 THEN 'level3'
              WHEN 5 THEN 'medium' WHEN 6 THEN 'high' WHEN 7 THEN 'standard' ELSE NULL
            END AS registration_level,
            n.beneficiary_countries,
            n.last_fetched_at AS updated_at,
            n.is_opportunity,
            NULL AS share_summary,
            NULL AS share_summary_en,
            n.incoterm,
            n.payment_terms,
            n.delivery_days_required,
            n.contract_duration_days,
            (SELECT JSON_OBJECT(
               'questionsDeadline', (SELECT at FROM notice_time_point WHERE notice_id = n.id AND kind = 1 ORDER BY at LIMIT 1),
               'siteVisit', (SELECT at FROM notice_time_point WHERE notice_id = n.id AND kind = 2 ORDER BY at LIMIT 1),
               'award', (SELECT at FROM notice_time_point WHERE notice_id = n.id AND kind = 5 ORDER BY at LIMIT 1),
               'deliveryRaw', (SELECT label FROM notice_time_point WHERE notice_id = n.id AND kind = 8 LIMIT 1)
             )) AS timeline,
            (SELECT GROUP_CONCAT(c.code ORDER BY c.code) FROM notice_ugt_label c WHERE c.notice_id = n.id) AS backbone_path
       FROM notice n
       LEFT JOIN platform pl ON pl.id = n.platform_id
      WHERE n.id = ? LIMIT 1`,
    [noticeId],
  )) as [RowDataPacket[], unknown];

  const row = rows[0];
  if (!row) return null;
  if (Number(row.entry_source) === 2 && Number(row.rfq_status) === 1) return null;
  const r = row as Record<string, unknown>;
  r.attachments = parseJsonArray(r.attachments);
  r.external_links = parseJsonArray(r.external_links);
  r.timeline = parseJsonObject(r.timeline);
  return row;
}

function parseJsonArray(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) {
    try {
      const x = JSON.parse(v);
      return Array.isArray(x) ? x : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonObject(v: unknown): Record<string, unknown> | null {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === "string" && v.trim()) {
    try {
      const x = JSON.parse(v);
      return x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

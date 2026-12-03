/**
 * 商机视图（notice + 抽取子表现场拼装）
 *
 * @module lib/services/notices/opportunity-view
 * @description 不再读 bid_opportunities。商机页/报告/翻译需要的字段全部来自：
 *              notice（公告主数据） + notice_extract（当前批次摘要）
 *              + notice_requirement（资格/技术/供应商条件）
 *              + notice_item（AI 产品） + notice_doc（附件/培训链接）。
 *              旧文本块在这里按类型聚合，不落第二份存储。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

/** 旧商机行形状：只为现有报告/翻译消费方保留，不写库。 */
export type OpportunityViewRow = RowDataPacket & {
  id: number;
  source_notice_id: string | null;
  source_url: string | null;
  title: string | null;
  reference: string | null;
  notice_type: string | null;
  registration_level: number | null;
  agency: string | null;
  agency_full: string | null;
  country: string | null;
  beneficiary_countries: string | null;
  published_date: string | null;
  deadline: string | null;
  deadline_ts: number | null;
  deadline_timezone: string | null;
  incoterms: string | null;
  estimated_value: string | null;
  description: string | null;
  description_cn: string | null;
  description_other: string | null;
  bid_overview: string | null;
  supplier_conditions: string | null;
  eligibility: string | null;
  technical_hurdles: string | null;
  training_link: string | null;
  industry: string | null;
  contacts: unknown;
  documents: unknown;
  external_links: unknown;
  ai_products: unknown;
  ai_analysis: string | null;
  status: number;
  priority: number;
  remark: string | null;
  audit_status: number;
  review_status: string;
  is_qualified: number;
  update_time: number | null;
  source_platform: string | null;
  extract_id: number | null;
};

const TITLE_EXTRACT_SQL = `COALESCE(
  n.active_extract_id,
  (SELECT e2.id FROM notice_extract e2
    WHERE e2.notice_id = n.id AND e2.status = 2
    ORDER BY e2.id DESC LIMIT 1)
)`;

/** 按 notice.id 拼一条商机视图；不存在返回 null。 */
export async function loadOpportunityViewById(
  pool: Pool,
  noticeId: number,
): Promise<OpportunityViewRow | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT n.id, n.source_notice_id, n.source_url,
            n.title_orig AS title, n.buyer_reference AS reference,
            COALESCE(n.procurement_type_raw, CAST(n.procurement_type AS CHAR)) AS notice_type,
            n.registration_level, n.buyer_name_raw AS agency,
            COALESCE(n.buyer_name_zh, n.buyer_name_raw) AS agency_full,
            n.country_code AS country, n.beneficiary_countries,
            FROM_UNIXTIME(NULLIF(n.published_at, 0)) AS published_date,
            FROM_UNIXTIME(NULLIF(n.deadline_at, 0)) AS deadline,
            n.deadline_at AS deadline_ts, n.deadline_timezone,
            n.incoterm AS incoterms,
            COALESCE(n.amount_raw, CAST(n.amount_value AS CHAR)) AS estimated_value,
            n.content_orig AS description,
            COALESCE(n.content_zh, e.summary_zh) AS description_cn,
            n.content_en AS description_other,
            e.summary_zh AS bid_overview, e.summary_zh AS ai_analysis,
            n.industry_code AS industry, n.contacts,
            (SELECT JSON_ARRAYAGG(JSON_OBJECT('name', d.name, 'url', d.source_url,
                       'type', d.mime, 'size', d.size_bytes))
               FROM notice_doc d WHERE d.notice_id = n.id AND d.kind <> 2) AS documents,
            (SELECT JSON_ARRAYAGG(JSON_OBJECT('name', d.name, 'url', d.source_url,
                       'type', d.mime, 'size', d.size_bytes))
               FROM notice_doc d WHERE d.notice_id = n.id AND d.kind = 2) AS external_links,
            (SELECT JSON_ARRAYAGG(JSON_OBJECT('name', i.name_zh, 'quantity', i.quantity, 'unit', i.unit))
               FROM notice_item i WHERE i.extract_id = e.id) AS ai_products,
            (SELECT d.source_url FROM notice_doc d
              WHERE d.notice_id = n.id AND d.kind = 2
              ORDER BY d.seq LIMIT 1) AS training_link,
            COALESCE(pl.name_cn, pl.name_zh, pl.code) AS source_platform,
            e.id AS extract_id,
            n.last_fetched_at AS update_time,
            n.is_opportunity AS is_qualified
       FROM notice n
       LEFT JOIN notice_extract e ON e.id = ${TITLE_EXTRACT_SQL}
       LEFT JOIN platform pl ON pl.id = n.platform_id
      WHERE n.id = ? LIMIT 1`,
    [noticeId],
  );
  const row = rows[0] as OpportunityViewRow | undefined;
  if (!row) return null;

  const extractId = row.extract_id == null ? 0 : Number(row.extract_id);
  const requirements = extractId > 0
    ? (await pool.query<RowDataPacket[]>(
        `SELECT type, title, raw_text FROM notice_requirement
          WHERE notice_id = ? AND extract_id = ? ORDER BY seq`,
        [noticeId, extractId],
      ))[0]
    : [];
  const textOf = (types: number[]): string | null => {
    const lines = requirements
      .filter((r) => types.includes(Number(r.type)))
      .map((r) => `${String(r.title ?? "").trim()}${r.raw_text ? `：${String(r.raw_text).trim()}` : ""}`)
      .filter(Boolean);
    return lines.length ? lines.join("\n") : null;
  };

  return {
    ...row,
    eligibility: textOf([1, 2, 3, 6]),
    technical_hurdles: textOf([7]),
    supplier_conditions: textOf([4, 5, 8, 9, 10, 11, 12, 13, 14]),
    status: 0,
    priority: 0,
    remark: null,
    audit_status: 0,
    review_status: "approved",
  };
}

/** 供 featured/report 入口使用：接受 notice.id 或旧 identity 行。 */
export async function loadOpportunityViewForNotice(
  pool: Pool,
  notice: { id?: number | string; noticeId?: number | string } | null | undefined,
): Promise<OpportunityViewRow | null> {
  const id = Number(notice?.id ?? notice?.noticeId ?? 0);
  return id > 0 ? loadOpportunityViewById(pool, id) : null;
}

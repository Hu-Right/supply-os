/**
 * 服务表详情读取：直接返回 notice_public 原字段，不做别名映射。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

export async function findPublicDetail(pool: Pool, noticePk: number): Promise<RowDataPacket | null> {
  const [rows] = await pool.query(
    `SELECT p.notice_pk, p.notice_id, p.source_url, p.reference, p.title, p.title_cn, p.description, p.description_cn,
            p.content_level, p.industry, p.published_ts, p.deadline_ts, p.deadline_state,
            p.deadline_type, p.deadline_timezone,
            p.country_code, p.country_codes, p.notice_type_code, p.platform_name,
            p.buyer_name, p.buyer_name_cn, p.estimated_value, p.currency_code,
            p.contacts, p.attachments, p.external_links, p.registration_level,
            p.beneficiary_countries, p.supplier_conditions, p.eligibility, p.technical_hurdles,
            p.updated_at, p.is_opportunity, p.timezone_source,
            p.incoterm, p.payment_terms, p.delivery_days_required, p.contract_duration_days, p.timeline
       FROM notice_public p
      WHERE p.notice_pk = ? LIMIT 1`,
    [noticePk],
  );
  return (rows as RowDataPacket[])[0] ?? null;
}





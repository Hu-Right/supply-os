/**
 * 迁移 132 · 移除临时 notice_rfq 扩展表
 *
 * 不能把 notice_rfq 变成新的影子表。采购配置仍由 procurement_projects 保存；
 * 公告公开字段继续由 notice 提供。有效读视图改回 notice + 采购项目表。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 132,
  name: "drop_notice_rfq_extension",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW procurement_projects_effective AS
       SELECT w.id, w.reference, w.buyer_id, w.version_no, w.status, w.source_type,
              w.partner_account_id, w.partner_board_id, w.buyer_name, w.buyer_type,
              w.contact_email, w.source_url, w.review_note, w.close_reason,
              COALESCE(NULLIF(n.title_zh, ''), w.title_zh) AS title_zh,
              COALESCE(NULLIF(n.title_en, ''), w.title_en) AS title_en,
              COALESCE(NULLIF(n.content_zh, ''), n.content_orig, w.background) AS background,
              w.purpose, w.internal_project_no, w.object_types, w.method,
              w.budget_amount, w.budget_currency, w.budget_public,
              w.delivery_country, w.delivery_city, w.delivery_address, w.deadline_date,
              w.install_needs, w.logistics_note,
              COALESCE(NULLIF(n.incoterm, ''), w.incoterm) AS incoterm,
              COALESCE(NULLIF(n.payment_terms, ''), w.payment_terms) AS payment_terms,
              w.guarantees, w.supplier_quals,
              COALESCE(n.deadline_at, w.quote_deadline_at) AS quote_deadline_at,
              w.supplier_confirm_date, w.contract_date, w.compliance, w.authorize_publish,
              w.contact_disclosure, w.primary_ugt_code,
              w.requirement_verify, w.fund_verify, w.submitted_at, w.published_at,
              w.created_at, w.updated_at, w.notice_pk,
              w.usage_env, w.incoterm_version, w.batch_delivery, w.batch_note,
              w.funding_source, w.contracting_mode, w.qty_tolerance, w.cert_requirements,
              w.delivery_country_code, w.incoterm_place, w.guarantee_config,
              w.supplier_type, w.removed_ts, w.allow_partial_bid, w.max_award_lots,
              w.partner_authorization_id, w.duplicate_of_project_id,
              w.max_price_amount, w.other_notes
         FROM procurement_projects w
         LEFT JOIN notice n ON n.id = w.notice_pk`,
    );
    await dbPool.query("DROP TABLE IF EXISTS notice_rfq");
  },
};

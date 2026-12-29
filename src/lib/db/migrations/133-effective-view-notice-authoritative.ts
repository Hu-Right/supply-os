/**
 * 迁移 133 · 有效项目视图的公告字段只认 notice
 *
 * 停写采购项目表的标题、正文、贸易术语、付款条件和报价截止时间后，
 * 视图不能再从项目表兜底，否则清空/覆盖 notice 时会被旧缓存“复活”。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 133,
  name: "effective_view_notice_authoritative",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW procurement_projects_effective AS
       SELECT w.id, w.reference, w.buyer_id, w.version_no, w.status, w.source_type,
              w.partner_account_id, w.partner_board_id, w.buyer_name, w.buyer_type,
              w.contact_email, w.source_url, w.review_note, w.close_reason,
              n.title_zh, n.title_en, n.content_zh AS background,
              w.purpose, w.internal_project_no, w.object_types, w.method,
              w.budget_amount, w.budget_currency, w.budget_public,
              w.delivery_country, w.delivery_city, w.delivery_address, w.deadline_date,
              w.install_needs, w.logistics_note, n.incoterm, n.payment_terms,
              w.guarantees, w.supplier_quals, n.deadline_at AS quote_deadline_at,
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
  },
};

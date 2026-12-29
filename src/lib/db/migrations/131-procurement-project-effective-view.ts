/**
 * 迁移 131 · 采购项目有效读视图（notice 聚合）
 *
 * 读路径从 procurement_projects 逐步切到本视图：公开公告字段取 notice，
 * 采购配置取 notice_rfq，流程字段仍取采购项目表。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 131,
  name: "procurement_project_effective_view",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query("ALTER TABLE notice_rfq ADD COLUMN internal_project_no varchar(120) NULL AFTER notice_id");
    await dbPool.query(
      `UPDATE notice_rfq r
         JOIN procurement_projects p ON p.notice_pk = r.notice_id
          SET r.internal_project_no = p.internal_project_no`,
    );
    await dbPool.query(
      `CREATE OR REPLACE VIEW procurement_projects_effective AS
       SELECT w.id, w.reference, w.buyer_id, w.version_no, w.status, w.source_type,
              w.partner_account_id, w.partner_board_id, w.buyer_name, w.buyer_type,
              w.contact_email, w.source_url, w.review_note, w.close_reason,
              n.title_zh, n.title_en, n.content_zh AS background,
              r.purpose, r.internal_project_no, r.object_types, r.method,
              r.budget_amount, r.budget_currency, r.budget_public,
              r.delivery_country, r.delivery_city, r.delivery_address, r.deadline_date,
              r.install_needs, r.logistics_note, n.incoterm, n.payment_terms,
              r.guarantees, r.supplier_quals, n.deadline_at AS quote_deadline_at,
              r.supplier_confirm_date, r.contract_date, r.compliance, r.authorize_publish,
              r.contact_disclosure, r.primary_ugt_code,
              w.requirement_verify, w.fund_verify, w.submitted_at, w.published_at,
              w.created_at, w.updated_at, w.notice_pk,
              r.usage_env, r.incoterm_version, r.batch_delivery, r.batch_note,
              r.funding_source, r.contracting_mode, r.qty_tolerance, r.cert_requirements,
              r.delivery_country_code, r.incoterm_place, r.guarantee_config,
              r.supplier_type, w.removed_ts, r.allow_partial_bid, r.max_award_lots,
              w.partner_authorization_id, w.duplicate_of_project_id,
              r.max_price_amount, r.other_notes
         FROM procurement_projects w
         LEFT JOIN notice n ON n.id = w.notice_pk
         LEFT JOIN notice_rfq r ON r.notice_id = w.notice_pk`,
    );
  },
};

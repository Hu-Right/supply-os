/**
 * 迁移 135 · 删除已写入 notice_requirement 的采购字段列
 *
 * 这些字段在 notice_requirement 已有固定标题的公开表达；有效视图从
 * notice.active_extract_id 下的同标题要求读取，不再从采购项目表取。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

const req = (title: string) => `(SELECT r.raw_text FROM notice_requirement r
  WHERE r.extract_id = n.active_extract_id AND r.title = '${title}'
  ORDER BY r.seq LIMIT 1)`;

export const migration: Migration = {
  version: 135,
  name: "drop_duplicate_notice_requirement_columns",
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
              ${req("安装/培训要求")} AS install_needs,
              ${req("物流与清关要求")} AS logistics_note,
              n.incoterm, n.payment_terms,
              ${req("保证金要求")} AS guarantees,
              ${req("供应商资格要求")} AS supplier_quals,
              n.deadline_at AS quote_deadline_at,
              w.supplier_confirm_date, w.contract_date, w.compliance, w.authorize_publish,
              w.contact_disclosure, w.primary_ugt_code,
              w.requirement_verify, w.fund_verify, w.submitted_at, w.published_at,
              w.created_at, w.updated_at, w.notice_pk,
              ${req("使用环境/工况")} AS usage_env,
              w.incoterm_version, w.batch_delivery, ${req("分批交付说明")} AS batch_note,
              ${req("资金来源")} AS funding_source, w.contracting_mode,
              ${req("质量公差")} AS qty_tolerance, w.cert_requirements,
              w.delivery_country_code, w.incoterm_place, w.guarantee_config,
              w.supplier_type, w.removed_ts, w.allow_partial_bid, w.max_award_lots,
              w.partner_authorization_id, w.duplicate_of_project_id,
              w.max_price_amount, ${req("其他补充事宜")} AS other_notes
         FROM procurement_projects w
         LEFT JOIN notice n ON n.id = w.notice_pk`,
    );
    await dbPool.query(
      `ALTER TABLE procurement_projects
         DROP COLUMN supplier_quals,
         DROP COLUMN usage_env,
         DROP COLUMN install_needs,
         DROP COLUMN logistics_note,
         DROP COLUMN batch_note,
         DROP COLUMN guarantees,
         DROP COLUMN funding_source,
         DROP COLUMN qty_tolerance,
         DROP COLUMN other_notes`,
    );
  },
};

/**
 * 迁移 138 · 主采购品类改由 notice_ugt_label 承载
 *
 * 草稿/提交同步都写 notice_ugt_label；有效视图从当前 primary 标签取回
 * primary_ugt_code。查重视图和审核队列视图也改用该标签。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

const req = (title: string) => `(SELECT r.raw_text FROM notice_requirement r
  WHERE r.extract_id = n.active_extract_id AND r.title = '${title}'
  ORDER BY r.seq LIMIT 1)`;
const primaryUgt = `(SELECT l.code FROM notice_ugt_label l
  WHERE l.notice_id = n.id AND l.is_primary = 1
  ORDER BY l.created_at, l.code LIMIT 1)`;

export const migration: Migration = {
  version: 138,
  name: "drop_duplicate_primary_ugt",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW procurement_projects_effective AS
       SELECT w.id, w.reference, w.buyer_id, w.version_no, w.status, w.source_type,
              w.partner_account_id, w.partner_board_id, w.buyer_name, w.buyer_type,
              w.contact_email, w.source_url, w.review_note, w.close_reason,
              n.title_zh, n.title_en, n.content_zh AS background,
              w.purpose, w.internal_project_no, w.object_types, w.method,
              w.budget_amount, w.budget_currency, w.budget_public,
              ${req("交付国家")} AS delivery_country,
              ${req("交付城市")} AS delivery_city,
              ${req("交付地址")} AS delivery_address,
              w.deadline_date,
              ${req("安装/培训要求")} AS install_needs,
              ${req("物流与清关要求")} AS logistics_note,
              n.incoterm, n.payment_terms,
              ${req("保证金要求")} AS guarantees,
              ${req("供应商资格要求")} AS supplier_quals,
              n.deadline_at AS quote_deadline_at,
              w.supplier_confirm_date, w.contract_date, w.compliance, w.authorize_publish,
              w.contact_disclosure, ${primaryUgt} AS primary_ugt_code,
              w.requirement_verify, w.fund_verify, w.submitted_at, w.published_at,
              w.created_at, w.updated_at, w.notice_pk,
              ${req("使用环境/工况")} AS usage_env,
              w.incoterm_version, w.batch_delivery, ${req("分批交付说明")} AS batch_note,
              ${req("资金来源")} AS funding_source, w.contracting_mode,
              ${req("质量公差")} AS qty_tolerance, w.cert_requirements,
              w.delivery_country_code, w.incoterm_place, w.guarantee_config,
              w.supplier_type, w.removed_ts, w.allow_partial_bid, w.max_award_lots,
              w.partner_authorization_id, w.duplicate_of_project_id,
              CAST(REPLACE(SUBSTRING_INDEX(${req("最高限价")}, ' ', -1), ',', '') AS DECIMAL(20,2))
                AS max_price_amount,
              ${req("其他补充事宜")} AS other_notes
         FROM procurement_projects w
         LEFT JOIN notice n ON n.id = w.notice_pk`,
    );
    await dbPool.query(
      `CREATE OR REPLACE VIEW v_procurement_active_duplicate_keys AS
         SELECT p.id AS project_id,
                p.reference,
                p.buyer_id,
                n.title_zh AS title_zh,
                UPPER(TRIM(${primaryUgt})) AS ugt_code,
                n.deadline_at AS deadline_at,
                p.status
           FROM procurement_projects p
           LEFT JOIN notice n ON n.id = p.notice_pk
          WHERE p.method = 'rfq'
            AND p.status IN ('submitted','under_review','approved','published')
            AND p.duplicate_of_project_id IS NULL`,
    );
    await dbPool.query(
      `CREATE OR REPLACE VIEW v_procurement_review_queue AS
       SELECT p.id AS project_id, p.reference, p.version_no AS version,
              n.title_zh AS title, ${primaryUgt} AS primary_ugt_code, p.budget_amount,
              p.budget_currency, p.budget_public, p.purpose,
              ${req("交付国家")} AS delivery_country, ${req("交付城市")} AS delivery_city,
              b.org_name AS buyer_org_name, b.status AS buyer_status,
              p.requirement_verify, p.fund_verify, p.submitted_at,
              TIMESTAMPDIFF(MINUTE, FROM_UNIXTIME(p.submitted_at), NOW()) AS waiting_minutes,
              a.status AS auth_status, a.signer_name AS auth_signer_name,
              a.signed_at AS auth_signed_at, a.scan_file_key AS auth_scan_file_key,
              a.scan_file_hash AS auth_scan_file_hash
         FROM procurement_projects p
         JOIN procurement_buyers b ON b.id = p.buyer_id
         LEFT JOIN notice n ON n.id = p.notice_pk
         LEFT JOIN (
           SELECT project_id, version_no, MAX(id) AS latest_id
             FROM procurement_authorizations
            GROUP BY project_id, version_no
         ) la ON la.project_id = p.id AND la.version_no = p.version_no
         LEFT JOIN procurement_authorizations a ON a.id = la.latest_id
        WHERE p.status IN ('submitted','under_review')`,
    );
    await dbPool.query("ALTER TABLE procurement_projects DROP COLUMN primary_ugt_code");
  },
};

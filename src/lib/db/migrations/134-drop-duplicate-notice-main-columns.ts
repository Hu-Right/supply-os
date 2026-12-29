/**
 * 迁移 134 · 删除采购项目表中已由 notice 主表承载的重复公告列
 *
 * 删除前先把仍引用这些列的视图改为读 notice：
 * - v_procurement_review_queue.title
 * - v_procurement_active_duplicate_keys.title_zh / deadline_at
 *
 * 删除列：title_zh, title_en, background, incoterm, payment_terms, quote_deadline_at。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 134,
  name: "drop_duplicate_notice_main_columns",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW v_procurement_active_duplicate_keys AS
         SELECT p.id AS project_id,
                p.reference,
                p.buyer_id,
                n.title_zh AS title_zh,
                UPPER(TRIM(p.primary_ugt_code)) AS ugt_code,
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
              n.title_zh AS title, p.primary_ugt_code, p.budget_amount,
              p.budget_currency, p.budget_public, p.purpose, p.delivery_country,
              p.delivery_city, b.org_name AS buyer_org_name, b.status AS buyer_status,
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
    await dbPool.query(
      `ALTER TABLE procurement_projects
         DROP COLUMN title_zh,
         DROP COLUMN title_en,
         DROP COLUMN background,
         DROP COLUMN incoterm,
         DROP COLUMN payment_terms,
         DROP COLUMN quote_deadline_at`,
    );
  },
};

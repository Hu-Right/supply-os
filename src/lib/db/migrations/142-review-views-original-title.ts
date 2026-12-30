/**
 * 迁移 142 · 审核队列/查重视图的标题回退原文
 *
 * 迁移 140 后平台 RFQ 的标题只存 title_orig，title_zh 对平台需求为空。
 * 审核队列仍直接取 n.title_zh，导致后台待审列表标题为空；查重视图同理。
 * 两个视图统一按「语言内容优先、缺失回退原文」读取标题，与有效视图口径一致。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

const primaryUgt = `(SELECT l.code FROM notice_ugt_label l
  WHERE l.notice_id = n.id AND l.is_primary = 1
  ORDER BY l.created_at, l.code LIMIT 1)`;

export const migration: Migration = {
  version: 142,
  name: "review_views_original_title",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW v_procurement_active_duplicate_keys AS
         SELECT p.id AS project_id,
                p.reference,
                p.buyer_id,
                COALESCE(NULLIF(n.title_zh, ''), n.title_orig) AS title_zh,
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
              COALESCE(NULLIF(n.title_zh, ''), n.title_orig) AS title,
              ${primaryUgt} AS primary_ugt_code, p.budget_amount,
              p.budget_currency, p.budget_public, p.purpose,
              (SELECT r.raw_text FROM notice_requirement r
                WHERE r.extract_id = n.active_extract_id AND r.title = '交付国家'
                ORDER BY r.seq LIMIT 1) AS delivery_country,
              (SELECT r.raw_text FROM notice_requirement r
                WHERE r.extract_id = n.active_extract_id AND r.title = '交付城市'
                ORDER BY r.seq LIMIT 1) AS delivery_city,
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
  },
};

/**
 * 迁移 129 · 查重视图读取 notice 标题与截止时间
 *
 * 查重键仍为买家 + 主品类 + 截止时间；没有品类时的标题回退必须跟公告同一份
 * 数据，避免表单改了 notice、查重还在匹配采购项目缓存。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 129,
  name: "duplicate_view_notice_fields",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW v_procurement_active_duplicate_keys AS
         SELECT p.id AS project_id,
                p.reference,
                p.buyer_id,
                COALESCE(NULLIF(n.title_zh, ''), p.title_zh) AS title_zh,
                UPPER(TRIM(p.primary_ugt_code)) AS ugt_code,
                COALESCE(n.deadline_at, p.quote_deadline_at) AS deadline_at,
                p.status
           FROM procurement_projects p
           LEFT JOIN notice n ON n.id = p.notice_pk
          WHERE p.method = 'rfq'
            AND p.status IN ('submitted','under_review','approved','published')
            AND p.duplicate_of_project_id IS NULL`,
    );
  },
};

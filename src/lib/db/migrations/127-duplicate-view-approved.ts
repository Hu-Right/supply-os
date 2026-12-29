/**
 * 迁移 127 · 查重视图纳入“待发布”状态
 *
 * 平台复核通过后项目进入 approved（待采购方确认发布），仍属于有效需求，
 * 重复提交检查必须把它视作活跃项目，直到正式发布或关闭。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 127,
  name: "duplicate_view_approved",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW v_procurement_active_duplicate_keys AS
         SELECT p.id AS project_id,
                p.reference,
                p.buyer_id,
                UPPER(TRIM(p.primary_ugt_code)) AS ugt_code,
                p.quote_deadline_at AS deadline_at,
                p.status,
                p.title_zh
           FROM procurement_projects p
          WHERE p.method = 'rfq'
            AND p.status IN ('submitted','under_review','approved','published')
            AND p.duplicate_of_project_id IS NULL`,
    );
  },
};

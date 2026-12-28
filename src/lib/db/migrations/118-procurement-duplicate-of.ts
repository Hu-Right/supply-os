/**
 * 迁移 118 · 采购需求重复识别指针
 *
 * 同一采购主体 + 同一主品目 + 同一报价截止时间的有效 RFQ 视为重复。
 * 后提交的一条不重复进入审核/投影，只记录 duplicate_of_project_id 指向先进入流程的需求。
 * v_procurement_active_duplicate_keys 是主站与代理子站共用的查重数据契约。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, ensureIndex, type Migration } from "./runner";

export const migration: Migration = {
  version: 118,
  name: "procurement_duplicate_of",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_projects",
      "duplicate_of_project_id",
      "duplicate_of_project_id INT UNSIGNED DEFAULT NULL COMMENT '同一采购主体/主品目/截止时间的已有需求 id；本需求不再重复投影'",
    );
    await ensureIndex(
      dbPool,
      "procurement_projects",
      "idx_proj_duplicate_of",
      "ALTER TABLE procurement_projects ADD KEY idx_proj_duplicate_of (duplicate_of_project_id)",
    );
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
            AND p.status IN ('submitted','under_review','published')
            AND p.duplicate_of_project_id IS NULL`,
    );
  },
};

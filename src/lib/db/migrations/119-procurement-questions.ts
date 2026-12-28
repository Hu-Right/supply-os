/**
 * 迁移 119 · RFQ 提问与答疑
 *
 * 供应商在报价截止前提交问题；采购方答复后所有供应商可见。
 * 答复必须声明不改变采购范围、供应商资格和评标办法，实质性变更仍走补遗/撤回重发。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 119,
  name: "procurement_questions",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS procurement_questions (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        project_id INT UNSIGNED NOT NULL COMMENT 'procurement_projects.id',
        version_no INT UNSIGNED NOT NULL COMMENT '提问时的需求版本',
        supplier_id INT UNSIGNED NOT NULL COMMENT 'supplier.id',
        user_id BIGINT UNSIGNED NOT NULL COMMENT '提问账号 users.id',
        question VARCHAR(1000) NOT NULL COMMENT '供应商问题',
        status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/answered',
        answer VARCHAR(2000) DEFAULT NULL COMMENT '采购方答复',
        answered_by BIGINT UNSIGNED DEFAULT NULL COMMENT '答复账号 users.id',
        answered_at INT UNSIGNED DEFAULT NULL COMMENT '答复时间（秒）',
        non_substantive_attestation TINYINT(1) NOT NULL DEFAULT 0 COMMENT '答复人确认不改变采购条件',
        created_at INT UNSIGNED NOT NULL,
        updated_at INT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY idx_pq_project (project_id, version_no, status, id),
        KEY idx_pq_author (user_id, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        COMMENT='RFQ 供应商提问与采购方公开答复'`,
    );
  },
};

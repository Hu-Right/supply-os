/**
 * 迁移 122 · 合同履约节点与验收
 *
 * pending（待履约）→ submitted（供应商已提交，待采购方验收）
 * → accepted（验收通过）或 rejected（需整改，可重新提交）。
 * 有未通过验收的履约节点时，合同不能直接标记履约完成。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 122,
  name: "procurement_contract_milestones",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS procurement_contract_milestones (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        contract_id BIGINT UNSIGNED NOT NULL,
        project_id INT UNSIGNED NOT NULL,
        title VARCHAR(200) NOT NULL,
        description VARCHAR(1000) DEFAULT NULL,
        due_date DATE DEFAULT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/submitted/accepted/rejected',
        submission_note VARCHAR(1000) DEFAULT NULL,
        submitted_by BIGINT UNSIGNED DEFAULT NULL,
        submitted_at INT UNSIGNED DEFAULT NULL,
        review_note VARCHAR(1000) DEFAULT NULL,
        reviewed_by BIGINT UNSIGNED DEFAULT NULL,
        reviewed_at INT UNSIGNED DEFAULT NULL,
        created_by BIGINT UNSIGNED NOT NULL,
        created_at INT UNSIGNED NOT NULL,
        updated_at INT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY idx_pcm_contract (contract_id, status, id),
        KEY idx_pcm_project (project_id, status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        COMMENT='合同履约节点：供应商提交、采购方验收'`,
    );
  },
};

/**
 * 迁移 124 · 履约节点证据附件
 *
 * 文件字节复用 upload_files；本表只保存节点证据元数据和审计关系。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 124,
  name: "contract_milestone_files",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS procurement_milestone_files (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         milestone_id BIGINT UNSIGNED NOT NULL,
         project_id INT UNSIGNED NOT NULL,
         filename VARCHAR(255) NOT NULL,
         file_key VARCHAR(255) NOT NULL,
         content_type VARCHAR(100) NOT NULL DEFAULT '',
         file_hash CHAR(64) NOT NULL,
         size_bytes INT UNSIGNED NOT NULL,
         uploaded_by BIGINT UNSIGNED NOT NULL,
         uploaded_at INT UNSIGNED NOT NULL,
         PRIMARY KEY (id),
         KEY idx_milestone (milestone_id, uploaded_at),
         KEY idx_project (project_id),
         UNIQUE KEY uk_file_key (file_key)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
         COMMENT='履约节点证据附件（字节在 upload_files）'`,
    );
  },
};

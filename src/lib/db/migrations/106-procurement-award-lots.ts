/**
 * 迁移 106 · 按标包定标
 *
 * @module lib/db/migrations/106-procurement-award-lots
 * @description 多标包采购按包分别授标：一个项目多条中标行，一条标包一行。
 *              与既有单行 procurement_awards 并存，旧单家中标路径不改。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 106,
  name: "procurement_award_lots",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS procurement_award_lots (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         project_id BIGINT UNSIGNED NOT NULL,
         version_no INT UNSIGNED NOT NULL,
         tender_id BIGINT UNSIGNED NOT NULL,
         lot_id BIGINT UNSIGNED NOT NULL,
         response_id BIGINT UNSIGNED NOT NULL,
         supplier_id BIGINT UNSIGNED NOT NULL,
         amount DECIMAL(18,2) NULL,
         currency VARCHAR(8) NULL,
         reason VARCHAR(500) NOT NULL,
         decided_by BIGINT UNSIGNED NOT NULL,
         created_ts BIGINT UNSIGNED NOT NULL,
         PRIMARY KEY (id),
         UNIQUE KEY uk_award_lot (project_id, version_no, lot_id),
         KEY idx_award_lot_response (response_id),
         KEY idx_award_lot_supplier (supplier_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
       COMMENT='按标包定标结果；一条标包一行'`,
    );
  },
};

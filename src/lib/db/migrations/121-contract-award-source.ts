/**
 * 迁移 121 · 合同关联兼容单笔与按标包中标
 *
 * procurement_awards 与 procurement_award_lots 各有独立自增 id，合同必须同时记录来源，
 * 否则两条中标行的 award_id 可能相同。合同改为 (award_source, award_id) 唯一。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, ensureIndex, type Migration } from "./runner";

export const migration: Migration = {
  version: 121,
  name: "contract_award_source",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_contracts",
      "award_source",
      "award_source VARCHAR(16) NOT NULL DEFAULT 'single' COMMENT 'single=procurement_awards / lot=procurement_award_lots' AFTER award_id",
    );
    const [oldIndex] = await dbPool.query(
      `SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'procurement_contracts'
          AND INDEX_NAME = 'uq_pcontract_award'`,
    );
    if (Number((oldIndex as Array<{ n: number }>)[0]?.n ?? 0) > 0) {
      await dbPool.query("ALTER TABLE procurement_contracts DROP INDEX uq_pcontract_award");
    }
    await ensureIndex(
      dbPool,
      "procurement_contracts",
      "uq_pcontract_award",
      "ALTER TABLE procurement_contracts ADD UNIQUE KEY uq_pcontract_award (award_source, award_id)",
    );
  },
};

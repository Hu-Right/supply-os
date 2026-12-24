/**
 * 迁移 115 · 删除供应商旧认证文本列 `supplier.certification`
 *
 * @module lib/db/migrations/115-drop-supplier-legacy-certification
 * @description 2026-11-19 迁移 057 起，认证唯一事实源已切到
 *              `certification_tags` + `certification_meta`（能力档案/证书聚合同源）；
 *              旧 `supplier.certification` varchar 文本列停写、三仓业务代码不再读取。
 *              2026-12-24 清理收口：备份历史值后物理删除该列。
 *
 *              备份：exports/supplier-consistency-20261223/supplier_certification_legacy_before.ndjson.gz
 *              （921 条非空旧文本）。
 *              幂等：列不存在时直接返回；baseline.sql 同步移除该列。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 115,
  name: "drop_supplier_legacy_certification",
  async up(dbPool: Pool): Promise<void> {
    const [cols] = await dbPool.query<RowDataPacket[]>(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplier' AND COLUMN_NAME = 'certification'`,
    );
    if (cols.length === 0) return;
    await dbPool.query("ALTER TABLE supplier DROP COLUMN certification");
  },
};

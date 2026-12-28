/**
 * 迁移 125 · RFQ 供应商类型声明
 *
 * 采购方可在 RFQ 限定制造商/授权代理；供应商报价时自述类型，随报价冻结进入回执。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 125,
  name: "response_supplier_type_declaration",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_responses",
      "supplier_type_declaration",
      "supplier_type_declaration VARCHAR(32) DEFAULT NULL COMMENT 'manufacturer/authorized_agent/trader/other'",
    );
  },
};

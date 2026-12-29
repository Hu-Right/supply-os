/**
 * 迁移 126 · 采购公告补充字段
 *
 * - 最高限价：中国政府采购/公共资源交易公告常见字段，可选；
 * - 其他补充事宜：保证金、样品、踏勘等公告补充说明，可选。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 126,
  name: "procurement_announcement_fields",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_projects",
      "max_price_amount",
      "max_price_amount DECIMAL(20,2) NULL COMMENT '最高限价（与预算币种一致）'",
    );
    await ensureColumn(
      dbPool,
      "procurement_projects",
      "other_notes",
      "other_notes TEXT NULL COMMENT '其他补充事宜'",
    );
  },
};

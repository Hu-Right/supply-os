/**
 * 迁移 093 · 采购项规格字段
 *
 * @module lib/db/migrations/093-notice-items-specs
 * @description `notice_items` 原来只有「品类 + 数量 + 单位」，没有规格参数，
 *              「采购说明」的表格只能显示两列，也无法按参数比对供应商能力。
 *              补三列：
 *              - specs：按品目属性模板填的键值（如 {"电压":"25kV","截面":"3×95mm²"}）
 *              - specs_confidence：该组规格的抽取置信度（<0.6 前端标待核验）
 *              - spec_template_code：用了哪套属性模板/族码，便于回溯口径
 *
 *              幂等：逐列检查 information_schema。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { Migration } from "./runner";

const TABLE = "notice_items";

async function columnSet(dbPool: Pool): Promise<Set<string>> {
  const [rows] = await dbPool.query<RowDataPacket[]>(
    `SELECT column_name AS c FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = ?`,
    [TABLE],
  );
  return new Set(rows.map((r) => String(r.c)));
}

export const migration: Migration = {
  version: 93,
  name: "notice_items_specs",
  async up(dbPool: Pool): Promise<void> {
    const have = await columnSet(dbPool);

    if (!have.has("specs")) {
      await dbPool.query(
        `ALTER TABLE ${TABLE} ADD COLUMN specs JSON NULL
          COMMENT '规格键值：{"参数名":"参数值"}；由抽取链路写入'`,
      );
    }
    if (!have.has("specs_confidence")) {
      await dbPool.query(
        `ALTER TABLE ${TABLE} ADD COLUMN specs_confidence DECIMAL(3,2) NULL
          COMMENT '规格抽取置信度 0~1；<0.6 前端标待核验'`,
      );
    }
    if (!have.has("spec_template_code")) {
      await dbPool.query(
        `ALTER TABLE ${TABLE} ADD COLUMN spec_template_code VARCHAR(16) NULL
          COMMENT '使用的属性模板/族码，便于回溯抽取口径'`,
      );
    }
  },
};

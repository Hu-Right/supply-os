/**
 * 迁移 099 · 权益目录更名（投标可行性报告 → 中文拆解报告）
 *
 * @module lib/db/migrations/099-benefit-bid-report-relabel
 * @description 投标可行性报告已全面下线；该权益码 `bid_feasibility_report` 仍用于
 *              详情页「投标材料」里的中文版订单拆解报告，因此不改码、只改对外名称，
 *              避免定价页/套餐对比继续宣传一个已不存在的功能。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 99,
  name: "benefit_bid_report_relabel",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      "UPDATE benefit_catalog SET name_zh = ? WHERE benefit_code = ?",
      ["中文拆解报告（企业版）", "bid_feasibility_report"],
    );
  },
};

/**
 * 迁移 103 · 退役「AI 审标与提交清单」权益
 *
 * @module lib/db/migrations/103-retire-ai-bid-review
 * @description 门户从未上线该功能（会员视图里仅剩 coming-soon 标记，无路由/页面/门控调用）。
 *              从权益目录与矩阵中移除，避免定价页继续展示无法交付的权益。
 *              删除前必须无额度池 / 增值服务充值落点引用；当前均无。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 103,
  name: "retire_ai_bid_review_benefit",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query("DELETE FROM plan_benefits WHERE benefit_code = ?", ["ai_bid_review"]);
    await dbPool.query("DELETE FROM benefit_catalog WHERE benefit_code = ?", ["ai_bid_review"]);
  },
}

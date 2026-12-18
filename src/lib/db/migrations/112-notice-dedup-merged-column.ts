/**
 * 迁移 112 · 公告跨平台去重主从指针 merged_into_notice_id
 *
 * @module lib/db/migrations/112-notice-dedup-merged-column
 * @description 同一标讯合法地发布在多个平台（TED 转载国家门户、商业聚合器转载官方源），
 *              notice 按 (platform_id, source_notice_id) 唯一键各存一行——列表/统计因此
 *              双计（实测 11,297 组 / 26,211 行）。本列是主从指针：主行 NULL，
 *              从行指向主行 id；去重策略 = 检索召回保留（从行文档可搜）+ 组装层折叠，
 *              选举规则见 src/lib/services/notice-v2/dedup-ranks.ts。
 *
 *              生产大表已按 ADR-0003 影子表流程加列（runtime/tmp/shadow-add-merged-column.py，
 *              2026-12-18 已切换）；本迁移供新环境/测试库补齐，幂等。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 112,
  name: "notice_dedup_merged_column",
  async up(dbPool: Pool): Promise<void> {
    const [cols] = (await dbPool.query(
      "SHOW COLUMNS FROM notice LIKE 'merged_into_notice_id'",
    )) as unknown as [unknown[], unknown];
    if ((cols as unknown[]).length > 0) return; // 幂等：列已存在（生产已按影子流程加列）
    await dbPool.query(
      `ALTER TABLE notice
         ADD COLUMN merged_into_notice_id BIGINT UNSIGNED NULL
           COMMENT '跨平台去重主从指针：从行指向主行 id；主行 NULL（notice-dedup-reconcile 每日维护）',
         ADD INDEX ix_merged_into (merged_into_notice_id)`,
    );
  },
};

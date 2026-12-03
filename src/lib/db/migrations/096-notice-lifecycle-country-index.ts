/**
 * 迁移 096 · 公告国家聚合覆盖索引
 *
 * @module lib/db/migrations/096-notice-lifecycle-country-index
 * @description 首页「覆盖国家数 / 世界地图」的聚合是按 `lifecycle` + 活跃截止谓词过滤后
 *              `GROUP BY country_code`。既有索引 `(country_code, deadline_at)` 不含
 *              `lifecycle`、也不覆盖活跃谓词里的 `deadline_at` 判断，优化器只能整段扫索引
 *              再逐行回表——实测 40.8s（86 万行）。
 *              补 `(lifecycle, country_code, deadline_at)` 覆盖索引后同一查询 3.3s、
 *              `COUNT(DISTINCT country_code)` 15.6s → 0.86s（索引独占扫描，无回表）。
 *
 *              幂等：索引已存在则跳过。
 */
import type { Pool } from "mysql2/promise";
import { ensureIndex, type Migration } from "./runner";

export const migration: Migration = {
  version: 96,
  name: "notice_lifecycle_country_index",
  async up(dbPool: Pool): Promise<void> {
    await ensureIndex(
      dbPool,
      "notice",
      "idx_lifecycle_country_deadline",
      "ADD INDEX idx_lifecycle_country_deadline (lifecycle, country_code, deadline_at)",
    );
  },
};

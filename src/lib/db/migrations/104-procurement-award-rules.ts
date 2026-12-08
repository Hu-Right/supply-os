/**
 * 迁移 104 · 事件级授标规则
 *
 * @module lib/db/migrations/104-procurement-award-rules
 * @description 标准多标包采购在事件级声明「是否允许按包投标」和「同一供应商最多中几个包」。
 *              这两个规则不属于某个标包，放在 procurement_projects；标包级只做评审方式覆盖。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 104,
  name: "procurement_award_rules",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_projects",
      "allow_partial_bid",
      "allow_partial_bid TINYINT(1) NOT NULL DEFAULT 1 COMMENT '是否允许供应商只投部分标包（1=允许）'",
    );
    await ensureColumn(
      dbPool,
      "procurement_projects",
      "max_award_lots",
      "max_award_lots INT UNSIGNED NULL COMMENT '同一供应商最多中标包数；NULL=不限'",
    );
  },
};

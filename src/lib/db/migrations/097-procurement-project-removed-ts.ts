/**
 * 迁移 097 · 采购需求「从我的列表移除」软隐藏位
 *
 * @module lib/db/migrations/097-procurement-project-removed-ts
 * @description 工作台（/settings/rfq）的删除入口分两级（2026-12-07 拍板）：
 *                · draft（草稿）→ 物理删除：从未提交、无冻结版本，连同明细/附件/事件一并清空；
 *                · closed（已关闭）→ 只从采购方列表移除：置 `removed_ts`，核验/定标/授权留痕
 *                  与对账口径全部保留，平台侧仍可追溯。
 *              在此之前 `closed` 是终态且列表不过滤，误建/撤回的单子永远挂在页面上，
 *              没有任何清理入口（撤回对草稿也生效，草稿只能被"关闭"成垃圾行）。
 *
 *              列名用 `removed_ts` 而非 `removed_at`：本库列名门禁 BG2 规定 `*_at` 必须是
 *              DATETIME/TIMESTAMP，`*_ts` 才是整数 epoch 秒。采购域历史列是 `*_at` + INT 的
 *              存量债（已冻结，见 check-db-column-glossary），新列不再往债里加。
 *
 *              幂等：列已存在则跳过。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 97,
  name: "procurement_project_removed_ts",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_projects",
      "removed_ts",
      "removed_ts int unsigned DEFAULT NULL COMMENT '采购方从工作台列表移除（软隐藏）时间（秒）；NULL=正常显示'",
    );
  },
};

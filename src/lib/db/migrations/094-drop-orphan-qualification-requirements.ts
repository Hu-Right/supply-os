/**
 * 迁移 094 · 退役孤儿表 `qualification_requirements`
 *
 * @module lib/db/migrations/094-drop-orphan-qualification-requirements
 * @description 这张表是早期「公告资格要求」的试做产物（31 行），字段形制与现在的
 *              `notice_requirement_items`（后台结构化拆解写入口径）重复，且**两个项目
 *              的代码都没有任何引用**（门户 0 处、后台 0 处）。
 *
 *              2026-11-30 拆解剥离：要求项的唯一落点是 `notice_requirement_items`，
 *              由后台 intelligence-daily 的结构化拆解写入；本表因此退役。
 *
 *              数据先行导出到 `runtime/bak-qualification_requirements-20261130.json`
 *              （31 行）后再删除，迁移本身幂等：表不存在则跳过。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { Migration } from "./runner";

const TABLE = "qualification_requirements";

export const migration: Migration = {
  version: 94,
  name: "drop_orphan_qualification_requirements",
  async up(dbPool: Pool): Promise<void> {
    const [rows] = await dbPool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM information_schema.tables
        WHERE table_schema = DATABASE() AND table_name = ?`,
      [TABLE],
    );
    if (Number(rows[0]?.n ?? 0) === 0) return;
    await dbPool.query(`DROP TABLE \`${TABLE}\``);
  },
};

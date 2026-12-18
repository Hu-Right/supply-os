/**
 * 迁移 111 · 公告中标方子表 notice_winner
 *
 * @module lib/db/migrations/111-notice-winner
 * @description 采集器 2026-12-18 新增 `notice_winner`：授标结果（notice_kind=5 结果公告/
 *              6 合同公告）的中标方 1:N 投影，属于 notice 主表的采集器子表。
 *              内网 staging 与采集器测试库已同构建表，云库缺此表会导致 notice-sync 无法搬运；
 *              本迁移补齐，表结构与采集器 `deploy/testdb/init.sql` / staging 一致。
 *
 *              幂等：CREATE TABLE IF NOT EXISTS。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 111,
  name: "notice_winner",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS notice_winner (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
         notice_id BIGINT UNSIGNED NOT NULL COMMENT '归属公告',
         position INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '第几家中标方，从 1 起',
         winner_name VARCHAR(255) NOT NULL COMMENT '中标方名称（原文）',
         entity_id VARCHAR(64) DEFAULT NULL COMMENT '注册号/税号（源站给了才填）',
         entity_scheme VARCHAR(32) DEFAULT NULL COMMENT '注册号体系（OCDS scheme / PL-NIP 等）',
         country_code CHAR(2) DEFAULT NULL COMMENT '中标方国别 ISO 3166',
         amount_value DECIMAL(20,2) DEFAULT NULL COMMENT '该家中标额（合同额）；缺失留空不猜',
         amount_currency CHAR(3) DEFAULT NULL COMMENT '该家中标额币种 ISO 4217',
         source_field VARCHAR(64) DEFAULT NULL COMMENT '证据来源字段（awards[].suppliers / contractors 等）',
         created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (id),
         UNIQUE KEY uk_notice_winner (notice_id, position),
         KEY idx_notice_winner_name (winner_name)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
       COMMENT='授标结果的中标方：notice 是唯一真相，本表是 kind=5/6 公告的 1:N 投影'`,
    );
  },
};

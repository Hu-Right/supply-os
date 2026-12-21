/**
 * 迁移 113 · 采购说明试读权益（免费用户可看一部分）
 *
 * @module lib/db/migrations/113-notice-description-preview-benefit
 * @description 2026-12-21：详情页采购说明对免费登录用户开放试读
 *              （平台整理 / 官方原文都只显示一部分：短内容 30%，长内容最多 200 字）。
 *              新增 notice_description_preview 权益：
 *                0=无 / 1=试读 / 2=完整
 *              免费、个人 = 试读；企业基础、企业尊享、内部全权 = 完整。
 *              完整公告仍由 notice_view 控制、完整平台整理仍由 notice_translation 控制，
 *              本权益只决定是否下发截断后的试读片段。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

const BENEFIT_CODE = "notice_description_preview";

export const migration: Migration = {
  version: 113,
  name: "notice_description_preview_benefit",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `INSERT INTO benefit_catalog (benefit_code, name_zh, value_kind, level_dict, sort_order)
       VALUES (?, ?, 'enum', JSON_OBJECT('0', '—', '1', '试读', '2', '完整'), 15)
       ON DUPLICATE KEY UPDATE
         name_zh = VALUES(name_zh),
         value_kind = VALUES(value_kind),
         level_dict = VALUES(level_dict),
         sort_order = VALUES(sort_order)`,
      [BENEFIT_CODE, "采购说明试读"]
    );

    const planLevels: Array<[string, number]> = [
      ["free", 1],
      ["personal_m", 1],
      ["personal_q", 1],
      ["personal_y", 1],
      ["business_m", 2],
      ["business_q", 2],
      ["business_y", 2],
      ["concierge_m", 2],
      ["concierge_q", 2],
      ["concierge_y", 2],
      ["internal_demo", 2],
    ];
    for (const [planCode, level] of planLevels) {
      await dbPool.query(
        `INSERT INTO plan_benefits (plan_code, benefit_code, value_level)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE
           value_level = VALUES(value_level),
           value_num = NULL,
           value_amount = NULL`,
        [planCode, BENEFIT_CODE, level]
      );
    }
  },
};

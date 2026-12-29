/**
 * 迁移 128 · 给既有 RFQ 项目补 notice 草稿身份
 *
 * 新增项目创建即建 notice；历史 draft/need_info/submitted/under_review/approved
 * 项目也需要同一个 notice 身份，后续表单才能直接写到这份 notice 聚合。
 * closed 项目不补：它们可能在结案时已清掉 notice_pk。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 128,
  name: "backfill_rfq_notice_drafts",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `INSERT IGNORE INTO notice
         (source_notice_id, source_url, title_orig, title_zh, content_orig, content_zh,
          platform_id, buyer_reference, language, notice_kind, procurement_type,
          procurement_category, amount_type, amount_state, amount_source,
          lifecycle, visibility, entry_source, rfq_status,
          timezone, deadline_timezone, timezone_source, first_fetched_at, last_fetched_at)
       SELECT p.reference, '', p.title_zh, p.title_zh,
              COALESCE(p.background, ''), COALESCE(p.background, ''),
              0, p.reference, 'zh', 2,
              CASE p.method WHEN 'itb' THEN 1 WHEN 'rfp' THEN 4 WHEN 'eoi' THEN 6 ELSE 3 END,
              0, 0, 0, 0,
              0, 1, 2, 1,
              'Asia/Shanghai', 'Asia/Shanghai', 1,
              UNIX_TIMESTAMP(), UNIX_TIMESTAMP()
         FROM procurement_projects p
        WHERE p.notice_pk IS NULL
          AND p.status IN ('draft','need_info','submitted','under_review','approved')`,
    );
    await dbPool.query(
      `UPDATE procurement_projects p
         JOIN notice n
           ON n.platform_id = 0
          AND n.entry_source = 2
          AND n.source_notice_id = p.reference
          SET p.notice_pk = n.id
        WHERE p.notice_pk IS NULL
          AND p.status IN ('draft','need_info','submitted','under_review','approved')`,
    );
  },
};

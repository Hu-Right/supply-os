/**
 * 平台 RFQ 公告草稿 — notice 聚合的身份起点
 *
 * @module lib/services/procurement/notice-drafts
 * @description RFQ 发布后只认 notice；因此草稿创建时就先分配 notice 行，
 *              采购项目表只保留流程身份（project.notice_pk 指向它）。
 *              草稿 lifecycle=0、rfq_status=1，不会进入公开搜索和列表。
 */
import type { Pool } from "mysql2/promise";

/** 为刚创建的采购项目分配 notice 草稿行，返回 notice.id。 */
export async function createPlatformNoticeDraft(
  db: Pool,
  input: { reference: string; at: number },
): Promise<number> {
  const [result] = await db.query(
    `INSERT INTO notice
       (source_notice_id, source_url, title_orig, title_zh, content_orig, content_zh,
        platform_id, buyer_reference, language, notice_kind, procurement_type,
        procurement_category, amount_type, amount_state, amount_source,
        lifecycle, visibility, entry_source, rfq_status,
        timezone, deadline_timezone, timezone_source, first_fetched_at, last_fetched_at)
     VALUES (?, '', '', '', '', '', 0, ?, 'zh', 2, 3, 0, 0, 0, 0,
             0, 1, 2, 1, 'Asia/Shanghai', 'Asia/Shanghai', 1, ?, ?)`,
    [input.reference, input.reference, input.at, input.at],
  );
  return Number((result as { insertId?: number } | undefined)?.insertId ?? 0);
}

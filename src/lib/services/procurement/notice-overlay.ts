/**
 * 公告内容读取覆盖：任何拿到的采购项目行，只要还有 notice_pk，就以 notice 为准。
 */
import type { Pool } from "mysql2/promise";
import type { ProjectRow } from "./projects-types";

export async function overlayProjectNotice(db: Pool, row: ProjectRow | null): Promise<ProjectRow | null> {
  if (!row?.notice_pk) return row;
  try {
    const [noticeRows] = await db.query(
      `SELECT title_orig, title_zh, title_en, content_orig, content_zh, deadline_at, incoterm, payment_terms
         FROM notice WHERE id = ? LIMIT 1`,
      [Number(row.notice_pk)],
    );
    const notice = (noticeRows as Array<Record<string, unknown>> | undefined)?.[0];
    if (!notice) return row;
    row.title_zh = String(notice.title_zh || notice.title_orig || "");
    row.title_en = notice.title_en == null ? null : String(notice.title_en);
    row.background = notice.content_zh || notice.content_orig
      ? String(notice.content_zh || notice.content_orig)
      : null;
    row.quote_deadline_at = notice.deadline_at == null ? null : Number(notice.deadline_at);
    row.incoterm = notice.incoterm == null ? null : String(notice.incoterm);
    row.payment_terms = notice.payment_terms == null ? null : String(notice.payment_terms);
  } catch (err) {
    console.warn("[procurement] notice 内容读取失败，回退项目字段:", (err as Error).message);
  }
  return row;
}

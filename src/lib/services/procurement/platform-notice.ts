/**
 * 判断一条 notice 是否对应已发布的平台 RFQ。
 *
 * 平台 RFQ 的展示数据统一由 notice 聚合（内容抽取结果 + 主表字段/子表）提供，
 * 这里只负责让详情接口识别平台 RFQ、跳过外部标讯的付费/行业授权闸门。
 */
import type { Pool } from "mysql2/promise";

export async function getPublishedPlatformRfqQuote(
  db: Pool,
  noticeId: number,
): Promise<{ projectId: number; deadlineAt: number | null } | null> {
  const [rows] = await db.query(
    `SELECT id, quote_deadline_at FROM procurement_projects_effective
      WHERE notice_pk = ? AND status = 'published'
      ORDER BY id DESC LIMIT 1`,
    [noticeId],
  );
  const row = (rows as Array<{ id?: number; quote_deadline_at?: number | string | null }>)[0];
  const projectId = Number(row?.id ?? 0);
  if (!projectId) return null;
  const deadline = row?.quote_deadline_at == null ? null : Number(row.quote_deadline_at);
  return { projectId, deadlineAt: Number.isFinite(deadline) ? deadline : null };
}

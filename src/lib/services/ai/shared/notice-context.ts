/**
 * AI 管线共享层：公告上下文获取
 * @module lib/services/ai/shared/notice-context
 * @description ai-score 与 ai-match 共用的"公告基础信息 + 机会资格条件"查询。
 *              此前同一份 SQL 在两个服务各持一份，收敛后评分/匹配/后续增强
 *              （历史中标注入、竞争分析）只改这一处。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { WIDE_LIMITS } from "@/lib/utils/notice-field-limits";
import { loadNoticeRequirements } from "@/lib/services/notice-public/requirements";

/** 公告上下文（description 截断 2000 字，供匹配粗筛做词项匹配，不直接进 LLM prompt） */
export interface NoticeContext {
  id: number;
  title: string;
  notice_type: string;
  country: string;
  deadline: unknown;
  estimated_value: unknown;
  description: string | null;
  /** 结构化资格/技术要求（notice_requirement_items 最新版本），供 AI prompt 使用 */
  requirements_text: string;
}

export async function fetchNoticeContext(pool: Pool, noticeId: number): Promise<NoticeContext | null> {
  const [rows] = await pool.query(
    `SELECT n.id, n.title, n.notice_type, n.country, n.deadline, n.estimated_value,
            LEFT(n.description, ${WIDE_LIMITS.description}) AS description
     FROM bid_notices n WHERE n.id = ? LIMIT 1`,
    [noticeId],
  );
  const base = (rows as RowDataPacket[])[0];
  if (!base) return null;

  // 资格条件唯一口径：notice_requirement_items 最新版本（旧三列已退役）。
  const requirements = await loadNoticeRequirements(pool, noticeId);
  return {
    ...(base as Record<string, unknown>),
    requirements_text: requirements.map((r) => r.title).join("\n"),
  } as NoticeContext;
}

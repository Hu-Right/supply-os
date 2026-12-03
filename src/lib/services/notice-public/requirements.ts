/**
 * 公告结构化资格要求读取（新主表 notice + notice_requirement）
 *
 * @module lib/services/notice-public/requirements
 * @description 读公告当前生效抽取批次的 `notice_requirement`，映射成现有详情 UI
 *              的资格项视图（type/importance 仍是字符串枚举）。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

export interface NoticeRequirementView {
  seq: number;
  type: string;
  importance: string;
  title: string;
  rawText?: string;
  confidence: number | null;
}

const TYPE_LABEL: Record<number, string> = {
  1: "certification", 2: "experience", 3: "financial", 4: "personnel",
  5: "localization", 6: "registration", 7: "technical", 8: "commercial",
  9: "delivery", 10: "submission", 11: "bond", 12: "warranty",
  13: "language", 14: "other",
};

const IMPORTANCE_LABEL: Record<number, string> = {
  1: "mandatory", 2: "scored", 3: "preferred",
};

export async function loadNoticeRequirements(pool: Pool, noticeId: number): Promise<NoticeRequirementView[]> {
  try {
    const [rows] = (await pool.query(
      `SELECT r.seq, r.type AS type_num, r.importance AS importance_num,
              r.title, r.raw_text, r.confidence
         FROM notice n
         JOIN notice_requirement r ON r.extract_id = n.active_extract_id
        WHERE n.id = ?
        ORDER BY r.seq`,
      [noticeId],
    )) as [RowDataPacket[], unknown];

    const views: NoticeRequirementView[] = [];
    for (const row of rows) {
      const title = String(row.title ?? "").trim();
      if (!title) continue;
      const raw = typeof row.raw_text === "string" ? row.raw_text.trim() : "";
      const seq = Number(row.seq);
      const confidence = row.confidence == null ? null : Number(row.confidence);
      views.push({
        seq: Number.isFinite(seq) ? seq : views.length + 1,
        type: TYPE_LABEL[Number(row.type_num)] ?? "other",
        importance: IMPORTANCE_LABEL[Number(row.importance_num)] ?? "",
        title,
        ...(raw && raw !== title ? { rawText: raw } : {}),
        confidence: confidence != null && Number.isFinite(confidence) ? confidence : null,
      });
    }
    return views;
  } catch {
    return [];
  }
}

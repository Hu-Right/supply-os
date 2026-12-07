/**
 * 公告译文数据访问层（新主表 notice 口径，2026-12-03）
 *
 * @module server/repos/notices/notice-translation.repo
 * @description `notice_translations` 退役后，译文缓存改为**主表列**：
 *              - `lang='zh'` → `title_zh` / `content_zh`
 *              - `lang='en'` → `title_en` / `content_en`
 *              - 其他语言：翻译表退役后不再维护，返回 null（由调用方回退原文）
 *
 *              对外方法名保持不变，便于 `translation/notice.ts` 与现有路由零改动。
 *              这里写的是「应用直写列」：只填空/更新目标列，不碰原文列。
 *              id 语义 = `notice.id`（与详情/列表/SEO 同一套 id）。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { toSimplified } from "../../utils/zh-convert";

function columnsOf(lang: string): { title: "title_zh" | "title_en"; desc: "content_zh" | "content_en" } | null {
  if (lang === "zh") return { title: "title_zh", desc: "content_zh" };
  if (lang === "en") return { title: "title_en", desc: "content_en" };
  return null;
}

export class NoticeTranslationRepo {
  constructor(private pool: Pool) {}

  /** 公告译文缓存（无缓存返回 null；description 可能为 null） */
  async findTranslationCache(noticeId: number, lang: string): Promise<RowDataPacket | null> {
    const cols = columnsOf(lang);
    if (!cols) return null;
    const [rows] = await this.pool.query(
      `SELECT ${cols.title} AS title_tr, ${cols.desc} AS description_tr
         FROM notice WHERE id = ? LIMIT 1`,
      [noticeId],
    );
    const row = (rows as RowDataPacket[])[0] ?? null;
    if (!row) return null;
    // 与旧行为对齐：没有任何译文时视为未命中（原表无行）
    if (!row.title_tr && !row.description_tr) return null;
    return row;
  }

  /** 仅更新译文描述（机会表覆盖重翻 / 描述补翻） */
  async updateTranslationDescription(noticeId: number, lang: string, descriptionTr: string, _model: string): Promise<void> {
    const cols = columnsOf(lang);
    if (!cols) return;
    await this.pool.query(
      `UPDATE notice SET ${cols.desc} = ? WHERE id = ?`,
      [lang === "zh" ? toSimplified(descriptionTr) : descriptionTr, noticeId],
    );
  }

  /** 译文缓存 upsert（descriptionTr 传 null 时仅缓存标题） */
  async upsertTranslation(
    noticeId: number,
    lang: string,
    titleTr: string,
    descriptionTr: string | null,
    _model: string,
  ): Promise<void> {
    const cols = columnsOf(lang);
    if (!cols) return;
    const title = lang === "zh" ? toSimplified(titleTr) : titleTr;
    const description = lang === "zh" && descriptionTr != null ? toSimplified(descriptionTr) : descriptionTr;
    await this.pool.query(
      `UPDATE notice
          SET ${cols.title} = COALESCE(?, ${cols.title}),
              ${cols.desc} = COALESCE(?, ${cols.desc})
        WHERE id = ?`,
      [title || null, description, noticeId],
    );
  }

  /** 指定语言译文是否已存在（英文中枢兜底前置检查） */
  async hasTranslation(noticeId: number, lang: string): Promise<boolean> {
    const cols = columnsOf(lang);
    if (!cols) return false;
    const [rows] = await this.pool.query(
      `SELECT 1 FROM notice
        WHERE id = ? AND (COALESCE(${cols.title}, '') <> '' OR COALESCE(${cols.desc}, '') <> '') LIMIT 1`,
      [noticeId],
    );
    return (rows as RowDataPacket[]).length > 0;
  }

  /** 英文中枢兜底 upsert（已有字段不被 null 覆盖） */
  async upsertEnPivotTranslation(
    noticeId: number,
    titleTr: string | null,
    descriptionTr: string | null,
    _model: string,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE notice
          SET title_en = COALESCE(?, title_en),
              content_en = COALESCE(?, content_en)
        WHERE id = ?`,
      [titleTr, descriptionTr, noticeId],
    );
  }
}

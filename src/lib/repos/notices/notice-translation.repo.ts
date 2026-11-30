/**
 * 公告译文数据访问层（服务表口径，2026-11-30）
 *
 * @module server/repos/notices/notice-translation.repo
 * @description `notice_translations` 退役后，译文缓存改为**服务表列**：
 *              - `lang='zh'` → `title_cn` / `description_cn`
 *              - `lang='en'` → `title_en` / `description_en`
 *              - 其他语言：翻译表退役后不再维护，返回 null（由调用方回退原文）
 *
 *              对外方法名保持不变，便于 `translation/notice.ts` 与现有路由零改动。
 *              这里写的是「应用直写列」：只填空/更新目标列，不碰原文列。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

type Lang = "zh" | "en";

function columnsOf(lang: string): { title: Lang extends never ? never : "title_cn" | "title_en"; desc: "description_cn" | "description_en" } | null {
  if (lang === "zh") return { title: "title_cn", desc: "description_cn" };
  if (lang === "en") return { title: "title_en", desc: "description_en" };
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
         FROM notice_public WHERE notice_pk = ? LIMIT 1`,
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
      `UPDATE notice_public SET ${cols.desc} = ? WHERE notice_pk = ?`,
      [descriptionTr, noticeId],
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
    await this.pool.query(
      `UPDATE notice_public
          SET ${cols.title} = COALESCE(?, ${cols.title}),
              ${cols.desc} = COALESCE(?, ${cols.desc})
        WHERE notice_pk = ?`,
      [titleTr || null, descriptionTr, noticeId],
    );
  }

  /** 指定语言译文是否已存在（英文中枢兜底前置检查） */
  async hasTranslation(noticeId: number, lang: string): Promise<boolean> {
    const cols = columnsOf(lang);
    if (!cols) return false;
    const [rows] = await this.pool.query(
      `SELECT 1 FROM notice_public
        WHERE notice_pk = ? AND (${cols.title} <> '' OR ${cols.desc} <> '') LIMIT 1`,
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
      `UPDATE notice_public
          SET title_en = COALESCE(?, title_en),
              description_en = COALESCE(?, description_en)
        WHERE notice_pk = ?`,
      [titleTr, descriptionTr, noticeId],
    );
  }
}

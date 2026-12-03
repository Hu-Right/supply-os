/**
 * 公告译文（新主表 notice + notice_extract）
 *
 * @module lib/services/notice-v2/translation
 * @description 不再读 notice_public / notice_translations，也不触发 LLM：
 *              中文取 title_zh/content_zh/抽取摘要，英文取 title_en/content_en/
 *              summary_en；没有译文时回退原文。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

interface NoticeTranslationRow extends RowDataPacket {
  titleOrig: string;
  titleZh: string | null;
  titleEn: string | null;
  contentOrig: string | null;
  contentZh: string | null;
  contentEn: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
}

async function getRow(pool: Pool, id: number): Promise<NoticeTranslationRow | null> {
  const [rows] = (await pool.query(
    `SELECT n.title_orig AS titleOrig, n.title_zh AS titleZh, n.title_en AS titleEn,
            n.content_orig AS contentOrig, n.content_zh AS contentZh, n.content_en AS contentEn,
            e.summary_zh AS summaryZh, e.summary_en AS summaryEn
       FROM notice n
       LEFT JOIN notice_extract e ON e.id = n.active_extract_id
      WHERE n.id = ? LIMIT 1`,
    [id],
  )) as [NoticeTranslationRow[], unknown];
  return rows[0] ?? null;
}

function clean(v: string | null | undefined): string {
  return String(v ?? "").trim();
}

/** 普通翻译：目标语言有现成译文就用，否则回退原文 */
export async function getNoticeTranslationV2(
  pool: Pool,
  id: number,
  lang: string,
): Promise<{ lang: string; title: string; description: string; cached: boolean }> {
  const row = await getRow(pool, id);
  if (!row) throw new Error("NOTICE_NOT_FOUND");
  if (lang === "zh") {
    const title = clean(row.titleZh) || clean(row.titleOrig);
    const description = clean(row.contentZh) || clean(row.summaryZh) || clean(row.contentOrig);
    return { lang, title, description, cached: Boolean(clean(row.titleZh) || clean(row.contentZh)) };
  }
  if (lang === "en") {
    const title = clean(row.titleEn) || clean(row.titleOrig);
    const description = clean(row.contentEn) || clean(row.summaryEn) || clean(row.contentOrig);
    return { lang, title, description, cached: Boolean(clean(row.titleEn) || clean(row.contentEn)) };
  }
  return { lang, title: clean(row.titleOrig), description: clean(row.contentOrig), cached: false };
}

/** 外文环境下把「平台整理」内容翻成目标语言：新体系只取 summary_en / content_orig */
export async function getCuratedTranslationV2(
  pool: Pool,
  id: number,
): Promise<{ lang: string; title: string | null; description: string; cached: boolean; source: "curated" }> {
  const row = await getRow(pool, id);
  if (!row) throw new Error("NOTICE_NOT_FOUND");
  const description = clean(row.summaryEn) || clean(row.contentEn) || clean(row.contentOrig);
  if (!description) throw new Error("NO_CURATED_CONTENT");
  return {
    lang: "en",
    title: clean(row.titleEn) || clean(row.titleOrig) || null,
    description,
    cached: Boolean(clean(row.summaryEn) || clean(row.contentEn)),
    source: "curated",
  };
}

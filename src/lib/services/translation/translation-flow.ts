/**
 * 公告翻译流程编排（架构评估 A4：自 notices/[id]/translation 路由下沉）
 *
 * @module lib/services/translation/translation-flow
 * @description 收口"按需公告翻译"的完整流程：中文快速路径（description_cn 直出 +
 *              标题异步翻译）与通用翻译路径。路由层只保留认证、限流、参数解析。
 *              业务失败以 RouteError（lib 级业务错误，含 status/code 元数据）抛出。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { NoticeDetailRepo } from "../../repos/notices/notice-detail.repo";
import type { NoticeTranslationRepo } from "../../repos/notices/notice-translation.repo";
import { RouteError } from "../../middleware/route-handler";
import { EC_TRANSLATION_UNAVAILABLE, EC_NOTICE_NOT_FOUND } from "@/shared/constants/api";
import {
  getTranslatedNoticeDetail,
  detectSourceLang,
  translateNoticeViaChain,
} from "./notice";
import { findQualifiedOpportunityForNotice } from "../notices/index";
import { syncNoticeIds } from "../meilisearch";
import { syncNoticeTitleCn, updatePublicEnglish } from "../notice-public/build";
import { TRANSLATION_MODEL } from "../../utils/notice-field-limits";
import { resolveLlmCredentials } from "../ai/shared/llm-credentials";

/** 通用路径返回的翻译载荷 */
type TranslationPayload = Awaited<ReturnType<typeof getTranslatedNoticeDetail>>;

/** 中文快速路径返回的载荷 */
interface ZhFastPathPayload {
  lang: "zh";
  title: string;
  description: string;
  cached: boolean;
  source: string;
}

/**
 * 译文对外契约（`/api/notices/:id/translation` 直接 json 出去的就是它）。
 * 之所以要把两个分支的并集具名导出：上一版 `notice-service.fetchNoticeTranslation`
 * 把返回类型抹成了 `Promise<unknown>`，于是路由侧、门禁、tsc 三方都看不见键名
 * （红线② 的整块透出只能靠类型层兜住时，类型不能再被抹平）。
 * 本契约字段全 camelCase：lang/title/description/cached/source/passthrough。
 */
export type NoticeTranslationPayload = TranslationPayload | ZhFastPathPayload;

export interface NoticeTranslationDeps {
  pool: Pool;
  detailRepo: NoticeDetailRepo;
  translationRepo: NoticeTranslationRepo;
}

/**
 * 平台整理内容的翻译载荷（中 → 目标语言）。
 * 与公告原文翻译是两套口径：源文本是 description_cn（平台整理结果），不是源站原文。
 * 结果写回服务表 `description_en`（2026-11-30 起该列只承载「英文版平台整理」），
 * 后续外文用户直接命中，不再重复消耗用户的 API Key。
 */
export interface CuratedTranslationPayload {
  lang: string;
  title: string | null;
  description: string;
  /** true = 服务表已有英文整理内容，未调用翻译链 */
  cached: boolean;
  source: "curated";
}

/**
 * 外文环境下把「平台整理」的中文内容翻成目标语言。
 * @param pool MySQL 连接池
 * @param noticeId 公告主键
 * @param lang 目标语言（en 等）
 * @param userId 用于取 BYOK 翻译凭据
 * @throws RouteError 404 公告不存在 / 503 无整理内容或翻译链路不可用
 */
export async function getCuratedTranslation(
  pool: Pool,
  noticeId: number,
  userId: number,
): Promise<CuratedTranslationPayload> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT description_cn, title_cn, description_en, title_en FROM notice_public WHERE notice_pk = ? LIMIT 1`,
    [noticeId],
  );
  const row = rows[0];
  if (!row) throw new RouteError(404, EC_NOTICE_NOT_FOUND, "公告不存在");

  // 已有英文整理内容：直接返回，不再调翻译链
  const existingDesc = String(row.description_en ?? "").trim();
  if (existingDesc) {
    return {
      lang: "en",
      title: String(row.title_en ?? "").trim() || null,
      description: existingDesc,
      cached: true,
      source: "curated",
    };
  }

  const desc = String(row.description_cn ?? "").trim();
  const title = String(row.title_cn ?? "").trim();
  if (!desc && !title) {
    throw new RouteError(503, EC_TRANSLATION_UNAVAILABLE, "本公告暂无平台整理内容");
  }

  let enTitle: string;
  let enDesc: string;
  try {
    const creds = await resolveLlmCredentials(pool, userId);
    // 目标语言固定 en：整理内容只有中文一种形态，英文是它的唯一译文
    const result = await translateNoticeViaChain(title, desc, "en", "zh", creds);
    enTitle = (result.translations[0] || title || "").trim();
    enDesc = (result.translations[1] || desc || "").trim();
  } catch {
    throw new RouteError(503, EC_TRANSLATION_UNAVAILABLE, "翻译服务暂不可用");
  }

  // 落库到服务表英文字段（只补空不覆盖）：之后所有外文用户直接读 description_en
  await updatePublicEnglish(pool, noticeId, enTitle || null, enDesc || null);

  return {
    lang: "en",
    title: enTitle || null,
    description: enDesc,
    cached: false,
    source: "curated",
  };
}
/**
 * 获取公告翻译内容。
 * @returns 翻译载荷（路由直接 JSON 序列化返回）
 * @throws RouteError 503/50001 翻译服务暂不可用；404/40006 公告不存在
 */
export async function getNoticeTranslation(
  deps: NoticeTranslationDeps,
  noticeId: number,
  lang: string,
  userId: number,
): Promise<NoticeTranslationPayload> {
  const { pool, detailRepo, translationRepo } = deps;

  // ── 中文快速路径：机会表 description_cn 直出（零翻译 API 调用）──
  if (lang === "zh") {
    const notice = await detailRepo.findDetail(noticeId);
    if (notice) {
      const opp = await findQualifiedOpportunityForNotice(pool, notice);
      const descCn = opp ? String(opp.description_cn || "").trim() : "";
      if (descCn) {
        const cached = await translationRepo.findTranslationCache(noticeId, "zh");
        if (cached?.title_tr) {
          // 最快路径：标题缓存 + description_cn 直出（< 100ms，零 API 成本）
          return {
            lang: "zh",
            title: cached.title_tr,
            description: descCn,
            cached: true,
            source: "description_cn",
          };
        }
        // 标题未缓存：立即返回原文标题 + description_cn，标题翻译异步执行
        const title = String(notice.title || "").trim();
        if (title) {
          const srcLang = detectSourceLang(title, "") ?? undefined;
          // 原文已是中文：直接缓存标题，零 API 成本
          if (srcLang === "zh") {
            await translationRepo.upsertTranslation(noticeId, "zh", title, null, TRANSLATION_MODEL.SAME_LANG);
            await syncNoticeTitleCn(pool, noticeId, title).catch(() => undefined);
            // 通过统一路径同步宽表
            void syncNoticeIds(pool, [noticeId]).catch(() => {});
          } else {
            // 原文非中文：立即返回原文标题，标题翻译异步执行（下次访问命中缓存）
            void (async () => {
              try {
                const creds = await resolveLlmCredentials(pool, userId);
                const result = await translateNoticeViaChain(title, "", "zh", srcLang, creds);
                if (result.provider !== TRANSLATION_MODEL.SAME_LANG && result.translations[0]) {
                  await translationRepo.upsertTranslation(noticeId, "zh", result.translations[0], null, result.provider);
                  await syncNoticeTitleCn(pool, noticeId, result.translations[0]).catch(() => undefined);
                  void syncNoticeIds(pool, [noticeId]).catch(() => {});
                }
              } catch {
                /* 异步标题翻译失败不影响当前响应 */
              }
            })();
          }
          return {
            lang: "zh",
            title,
            description: descCn,
            cached: false,
            source: "description_cn",
          };
        }
      }
    }
  }

  // ── 通用路径 ──
  try {
    const result = await getTranslatedNoticeDetail(noticeId, lang, { detailRepo, translationRepo }, pool, userId);

    // 通过统一路径同步宽表
    if (result.title && !result.cached) {
      void syncNoticeIds(pool, [noticeId]).catch(() => {});
    }

    return result;
  } catch (err: unknown) {
    if (err instanceof Error && err.message === "TRANSLATION_UNAVAILABLE") {
      throw new RouteError(503, EC_TRANSLATION_UNAVAILABLE, "翻译服务暂不可用");
    }
    if (err instanceof Error && err.message === "NOTICE_NOT_FOUND") {
      throw new RouteError(404, EC_NOTICE_NOT_FOUND, "公告不存在");
    }
    throw err;
  }
}


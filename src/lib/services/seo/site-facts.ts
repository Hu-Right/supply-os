/**
 * 站点规模事实 —— 对外口径单一事实源
 *
 * @module lib/services/seo/site-facts
 *
 * @description 2026-12-04 建立。此前「覆盖国家/地区」在站内有三个互不相同的数字：
 *
 *              - 首页数字墙 `/`：200（`notice.country_code` 去重，未过期有效公告口径）
 *              - `/faq` 第 3 题：189（硬编码，无来源，已过期）
 *              - `/sitemap/static.xml`：112（国别落地页的**提交门槛**，非覆盖数）
 *
 *              前两个是同一个问题的两种答案，AI 抓到会直接判定站点数据不可信。
 *              本模块把「口径定义」与「取值」收口到一处：
 *              数字一律走 `getHomeNoticeStats()`（与首页 ISR 服务端快照、
 *              `/api/notices/stats` 同一份缓存），口径一律引用 `COUNTRY_COVERAGE_BASIS`。
 *
 *              sitemap 的 20 条门槛（`COUNTRY_SITEMAP_MIN`）是**抓取预算策略**，
 *              与「覆盖多少国家」无关，不得对外表述为覆盖数——见 sitemap-sources.ts。
 */
import "server-only";
import type { Pool } from "mysql2/promise";
import { getPool } from "@/lib/db/pool";
import { getHomeNoticeStats } from "@/lib/services/notice-search";

/**
 * 「覆盖国家/地区」的权威口径。
 *
 * 对外文案、FAQ、结构化数据必须逐字引用这一句，不得另写表述。
 * 与 `stats.ts` 的 SQL 一一对应：
 * `COUNT(DISTINCT country_code) WHERE country_code 非空 AND 未过期有效公告`。
 */
export const COUNTRY_COVERAGE_BASIS = "当前存在未过期有效采购公告的国家/地区，按公告主国家字段去重";

/** 「采购机会总量」的权威口径（`notice` 主表中未过期的有效公告条数） */
export const ACTIVE_NOTICE_BASIS = "当前未过期的有效采购公告条数";

/** 规模数据装载超时（毫秒）：到点降级，避免构建期无库时挂起页面渲染 */
const FACTS_TIMEOUT_MS = 8_000;

export interface SiteFacts {
  /** 采购机会总量（未过期有效公告数） */
  activeNoticeCount: number;
  /** 覆盖国家/地区数（口径见 COUNTRY_COVERAGE_BASIS） */
  countryCount: number;
  /** 取值时间（ISO 8601，供页面标注"数据截至"用） */
  asOfISO: string;
}

/**
 * 读取站点规模事实。
 *
 * 任一步失败返回 `null`（不抛错）：调用方必须按「不臆造」原则降级为
 * 不带数字的口径说明，而不是渲染 0 或猜一个数。
 *
 * 超时竞速同首页/会员页口径：CI 构建机无库，`getPool()` **挂起**比抛异常更致命——
 * 静态生成预算会被下游降级链撑爆（首页 2026-10-31 实测 build 3 次全超时）。
 * 这里主动竞速，到点直接降级，绝不把挂起传给页面。
 */
export async function getSiteFacts(pool?: Pool): Promise<SiteFacts | null> {
  try {
    const stats = await Promise.race([
      getHomeNoticeStats(pool ?? getPool()),
      new Promise<null>((resolve) =>
        setTimeout(() => {
          console.warn("[site-facts] 规模数据装载超过 8s，降级为不带宽度的口径说明");
          resolve(null);
        }, FACTS_TIMEOUT_MS)
      ),
    ]);
    if (!stats) return null;
    if (!Number.isFinite(stats.countryCount) || stats.countryCount <= 0) {
      return null;
    }
    return {
      activeNoticeCount: stats.active,
      countryCount: stats.countryCount,
      asOfISO: new Date().toISOString(),
    };
  } catch (err) {
    console.error(
      "[site-facts] 规模数据不可用，页面将降级为不带宽度的口径说明:",
      (err as Error).message
    );
    return null;
  }
}

/** 把 ISO 时间戳格式化为「YYYY-MM-DD」，供页面标注数据截止日 */
export function formatFactsDate(asOfISO: string): string {
  const d = new Date(asOfISO);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(d)
    .replace(/\//g, "-");
}

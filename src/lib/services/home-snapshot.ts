/**
 * 首页快照（服务端直出数据）
 * Home Snapshot — server-side first-screen data for ISR prerender
 *
 * @module lib/services/home-snapshot
 * @description 首页数字墙 4 个数 + 世界地图国家计数的单一取数口：
 *              与 /api/notices/stats、/api/notices/countries、/api/suppliers
 *              走完全相同的 service/repo 口径（不得在此另写一份 SQL 算法），
 *              供 app/(public)/page.tsx 在 ISR 渲染期注入 initialHome，
 *              让静态 HTML 直接带真实数字（客户端 useHomeStats 随后照常
 *              后台刷新，接管 10 分钟轮询）。
 *
 *              取数失败不再直接抛给页面：优先回退「上一份成功快照」（内存未过期/已过期均可），
 *              再回退落盘快照 `runtime/seo/home-snapshot.json`。服务端直出必须始终带数字 +
 *              数据时间戳——否则 DB 一慢，AI 爬虫看到的首页就是「—」，与报告批评的
 *              "首页输出 0" 是同一类事故（2026-12-07 实测生产 standalone 出现过 15s 超时降级）。
 */
import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Pool } from "mysql2/promise";
import { getContext } from "@/lib/db/context";
import { getHomeNoticeStats, getNoticeDailyNew, getNoticeCountries } from "./notice-search";
import { listSupplierDirectoryPage } from "./suppliers-directory";
import { getHotTopics } from "./notice-search";
import { getHotSearches, hotSearchHref } from "./search-analytics";
import { getHomeNoticeColumn } from "./notice-v2/home-columns";
import type { HomeNoticeCard } from "@/types/home-notice";
import type { Supplier } from "../types/supplier";
import type { HotTopics } from "./notice-search/hot-topics";

/** 首页快照（形状与 features/home 的 HomeStatsData 一致，可序列化进 client props） */
export interface HomeSnapshot {
  noticeActive: number;
  noticeTodayNew: number;
  countryCount: number;
  certifiedSupplierCount: number;
  /** 库内供应商总数（全部审核状态，数字墙第四张卡） */
  supplierTotal: number;
  countries: Array<{ country: string; count: number }>;
  /**
   * 本份数字的取值时间（ISO 8601）。数字墙据此展示「数据截至」，
   * 也是回退落盘快照时判断"旧到什么程度"的唯一依据——不允许省略。
   */
  asOfISO: string;
}

/**
 * 组装首页快照。
 * - noticeActive：六路 COUNT 的 active（10 分钟服务端缓存；读新主表 notice）
 * - noticeTodayNew：北京时间自然日切窗（stats.ts 唯一口径，读 notice.first_fetched_at）
 * - countryCount：覆盖国家/地区数（读新主表 COUNT(DISTINCT country_code)，
 *   主国家 ISO2 口径、读侧零归一化；countries 列表仍供世界地图用，两者口径不同属有意）
 * - certifiedSupplierCount：已审通过的目录口径（countApproved，AboutSection「认证供应商」）
 * - supplierTotal：supplier 全表口径（countAll，数字墙「供应商总数」）
 *   两者与 /api/suppliers/stats 的 searchable / total 同源，避免首帧与刷新后跳变
 * - asOfISO：本份快照的成功取数时间，供「数据截至」与回退判断
 */
/** 首页快照进程缓存：ISR 每 60s 触发一次，但数字墙不应每次都等 5s 的 COUNT。 */
let homeSnapshotCache: { data: HomeSnapshot; expires: number } | null = null;

/** 测试/部署后强制刷新用 */
export function clearHomeSnapshotCache(): void {
  homeSnapshotCache = null;
}

/** 落盘快照路径：与 sitemap 快照同用 runtime/seo（部署持久目录）；测试可用 HOME_SNAPSHOT_FILE 覆盖 */
function homeSnapshotFile(): string {
  return (
    process.env.HOME_SNAPSHOT_FILE ||
    path.join(process.cwd(), "runtime", "seo", "home-snapshot.json")
  );
}

/** 只接受结构完整的快照：缺 asOfISO 或数字字段的老文件一律当损坏，不拿「没有时间的数字」充数 */
function parseHomeSnapshot(raw: unknown): HomeSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Partial<HomeSnapshot>;
  if (typeof v.asOfISO !== "string" || !Number.isFinite(new Date(v.asOfISO).getTime())) return null;
  const numbers = ["noticeActive", "noticeTodayNew", "countryCount", "certifiedSupplierCount", "supplierTotal"] as const;
  for (const key of numbers) {
    if (!Number.isFinite(Number(v[key]))) return null;
  }
  const countries = Array.isArray(v.countries)
    ? v.countries
        .filter(
          (c): c is { country: string; count: number } =>
            !!c && typeof c.country === "string" && Number.isFinite(Number(c.count))
        )
        .map((c) => ({ country: c.country, count: Number(c.count) }))
    : [];
  return {
    noticeActive: Number(v.noticeActive),
    noticeTodayNew: Number(v.noticeTodayNew),
    countryCount: Number(v.countryCount),
    certifiedSupplierCount: Number(v.certifiedSupplierCount),
    supplierTotal: Number(v.supplierTotal),
    countries,
    asOfISO: v.asOfISO,
  };
}

/** 读上一份落盘快照；不存在/损坏返回 null（调用方继续抛原错误） */
export async function readPersistedHomeSnapshot(): Promise<HomeSnapshot | null> {
  try {
    const raw = await readFile(homeSnapshotFile(), "utf8");
    return parseHomeSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** 成功取数后落盘（原子替换）；任何 IO 失败只 warn，不影响本次直出 */
async function persistHomeSnapshot(snapshot: HomeSnapshot): Promise<void> {
  const file = homeSnapshotFile();
  try {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(snapshot), "utf8");
    await rename(tmp, file);
  } catch (err) {
    console.warn("[home-snapshot] 快照落盘失败（不影响本次直出）:", (err as Error).message);
  }
}

export async function getHomeSnapshot(pool: Pool): Promise<HomeSnapshot> {
  if (homeSnapshotCache && homeSnapshotCache.expires > Date.now()) {
    return homeSnapshotCache.data;
  }
  try {
    // 国家列表只服务世界地图；不参与数字墙，单独兜底，慢查询不能拖垮整块快照。
    const countriesPromise = getNoticeCountries(pool).catch(() => [] as Array<{ country: string; count: number }>);
    const [stats, daily] = await Promise.all([
      getHomeNoticeStats(pool),
      getNoticeDailyNew(pool),
    ]);
    const repo = getContext().supplier.directoryRepo;
    const [supplierTotal, certifiedSupplierCount] = await Promise.all([
      repo.countAll(),
      repo.countApproved(),
    ]);
    const countries = await Promise.race([
      countriesPromise,
      new Promise<Array<{ country: string; count: number }>>((resolve) =>
        setTimeout(() => resolve([]), 2_000),
      ),
    ]);
    const snapshot: HomeSnapshot = {
      noticeActive: stats.active,
      noticeTodayNew: daily.todayNew,
      countryCount: stats.countryCount,
      certifiedSupplierCount,
      supplierTotal,
      countries,
      asOfISO: new Date().toISOString(),
    };
    homeSnapshotCache = { data: snapshot, expires: Date.now() + 5 * 60_000 };
    await persistHomeSnapshot(snapshot);
    return snapshot;
  } catch (err) {
    // 失败路径也必须有数字：先回退上一份内存快照（过期也用），再回退落盘快照。
    const stale = homeSnapshotCache?.data;
    if (stale) {
      console.warn(
        "[home-snapshot] 取数失败，回退上一份内存快照（asOf=" + stale.asOfISO + "）:",
        (err as Error).message
      );
      // 60s 内不再重试，避免库故障期间每个请求都去打一遍慢查询
      homeSnapshotCache = { data: stale, expires: Date.now() + 60_000 };
      return stale;
    }
    const persisted = await readPersistedHomeSnapshot();
    if (persisted) {
      console.warn(
        "[home-snapshot] 取数失败，回退落盘快照（asOf=" + persisted.asOfISO + "）:",
        (err as Error).message
      );
      homeSnapshotCache = { data: persisted, expires: Date.now() + 60_000 };
      return persisted;
    }
    throw err;
  }
}

// ── 首页三栏内容快照 ──

/** 真实热门搜索快照（与 /api/notices/hot-searches 同 shape；fallback 时 keywords 为空） */
export interface HotSearchesSnapshot {
  mode: "hot" | "fallback";
  keywords: Array<{ term: string; label: string; href: string }>;
}

/** 三栏内容快照（列表项形状与对应端点响应的 items 一致，可序列化进 client props） */
export interface HomeContentSnapshot {
  /** 热门品目大类（服务端 10 分钟缓存同源；null=该路失败回退客户端取数） */
  hotTopics: HotTopics | null;
  /** 真实热门搜索（数据不足/失败为 null → Hero 回退到数据覆盖榜） */
  hotSearches: HotSearchesSnapshot | null;
  /** 热门商机（notice.is_opportunity=1，最新发布 20 条）——/api/notices/home-columns?type=opportunity 同口径 */
  hotNotices: HomeNoticeCard[];
  /** 最新 RFQ 询价公告（notice.procurement_type=3，最新发布 20 条）——/api/notices/home-columns?type=rfq 同口径 */
  rfqNotices: HomeNoticeCard[];
  /** 优质供应商（最新 20 条）——/api/suppliers?pageSize=20&sort=latest 同口径 */
  suppliers: Supplier[];
}

/**
 * 组装首页三栏内容快照（ISR 渲染期直出，客户端 ContentColumns 挂载后后台刷新保新鲜）。
 * 三个列表彼此独立：任一路失败该列落空数组并留 warn，不拖垮其余两列
 * （数字墙快照的「整体抛出」语义在这里不适用——内容列缺一列不该全站降级）。
 *
 * 进程缓存 60 秒：三栏内容没有强时效（客户端挂载后本来就会再刷新一次），
 * 而每次 SSR 现查要 3 次库往返（供应商 count/page/证书文本），在库往返偏高的
 * 环境里这是首页最大的固定开销。
 */
const HOME_CONTENT_TTL_MS = 60_000;
let homeContentCache: { data: HomeContentSnapshot; expires: number } | null = null;

/** 测试/部署后强制刷新用 */
export function clearHomeContentSnapshotCache(): void {
  homeContentCache = null;
}

export async function getHomeContentSnapshot(pool: Pool): Promise<HomeContentSnapshot> {
  if (homeContentCache && homeContentCache.expires > Date.now()) {
    return homeContentCache.data;
  }
  const [hot, rfq, suppliers, hotTopicsR, hotSearchesR] = await Promise.allSettled([
    // 2026-12-03 起：热门商机 / 最新 RFQ 直接读新主表 notice（不再经 unified-search/Meili；
    // 首页曝光也不再写 user_search_log 污染热门搜索统计）
    getHomeNoticeColumn(pool, "opportunity", 20),
    getHomeNoticeColumn(pool, "rfq", 20),
    listSupplierDirectoryPage({ page: 1, pageSize: 20, sort: "latest" }),
    getHotTopics(pool),
    getHotSearches(pool, { limit: 8 }),
  ]);

  const settled = <T,>(r: PromiseSettledResult<T>, label: string, fallback: T): T => {
    if (r.status === "fulfilled") return r.value;
    console.warn(`[home-snapshot] 三栏内容 ${label} 失败，该列降级为空:`, (r.reason as Error)?.message);
    return fallback;
  };

  const hotResult = settled(hot, "hotNotices", [] as HomeNoticeCard[]);
  const rfqResult = settled(rfq, "rfqNotices", [] as HomeNoticeCard[]);
  const supplierResult = settled(suppliers, "suppliers", null);
  const hotTopicsResult = settled(hotTopicsR, "hotTopics", null);
  const hotSearchesResult = settled(hotSearchesR, "hotSearches", null);

  const result: HomeContentSnapshot = {
    // 首页是公开面（RSC 直出 + ISR 缓存，无法按账号个性化）：卡片只取 title_orig，
    // 不取 title_zh，避免公开面泄漏付费译文（与旧 maskTranslationFieldList 同口径）。
    hotNotices: hotResult,
    rfqNotices: rfqResult,
    suppliers: supplierResult ? supplierResult.items : [],
    hotTopics: hotTopicsResult,
    hotSearches: hotSearchesResult
      ? {
          mode: hotSearchesResult.mode,
          keywords: hotSearchesResult.terms.map((t) => ({
            term: t.term,
            label: t.label,
            href: hotSearchHref(t.term),
          })),
        }
      : null,
  };
  homeContentCache = { data: result, expires: Date.now() + HOME_CONTENT_TTL_MS };
  return result;
}

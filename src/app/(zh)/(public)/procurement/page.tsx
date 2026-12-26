// i18n-allow-file: SEO 落地页的 title/description 以中文主站语言硬编码；本地化需 locale 化路由架构，见 i18n 覆盖报告
/**
 * /procurement — 动态渲染（force-dynamic）
 *
 * 交互搜索层由客户端接管（PageClient）。
 *
 * 国别入口（2026-11-25 · GEO B 路线）：`?country=` 单独出现时，本页就是该国的国别页——
 * 输出独立的 title/description，并把 canonical 指向归一后的国家名（德国 / DE / Germany
 * 三种写法都收敛到同一个 URL）。这样做的前提是「搜索页自己可被收录」，从而不必再维护
 * 一套并行的 /procurement/country/{slug} 落地页（那 109 个页将 301 到本页后下线）。
 * 叠加任一其他筛选（关键词/品目/截止/预算…）即退回泛化 metadata，避免组合筛选进入索引。
 *
 * [2026-11-18 移除] 底部曾有一个「最新国际采购公告」服务端内链区块
 * （LatestNoticeLinks，按主表 `update_time DESC` 取 30 条）。删除原因：
 * 1) `bid_notices.update_time` 存在 `YYYYMMDDHHMMSS` 形态脏值（如 20261030012753），
 *    按它倒序会把 BOAMP 的「动态采购系统/框架协议」行（截止 2031~2037 年）顶到最前，
 *    页面看起来像“最新公告全是法国 2033 年截标的”，实际是排序字段错误；
 * 2) 该区块与上方搜索区内容重复，且页面已有 sitemap 与详情页入口，SEO 收益有限。
 * 若后续要恢复内链区块，必须先修正 update_time 口径（改用 create_time/发布时间）再上线。
 */
import type { Metadata } from "next";
import PageClient from "./page-client";
import { loadProcurementInitial, type ProcurementInitialFilters } from "./initial-data";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import { BROWSER_TITLE } from "@/lib/i18n/metadata";
import { countryName } from "@/shared/constants/countries";
import { countryParam } from "@/lib/services/seo/country-slug";
import { getContext } from "@/lib/db/context";
import { buildCountryNameMaps } from "@/lib/services/country/alias-store";
import { getNoticeDailyNew, getNoticeStats } from "@/lib/services/notice-search";
import type { SearchResultsInitial } from "@/features/procurement/hooks/search/useSearchResults";
import type { ListingStats } from "@/features/procurement/hooks/useListingStats";

export const dynamic = "force-dynamic";

/**
 * 会与 country 组合的筛选键：任一存在即视为「组合筛选页」，不做国别化。
 *
 * `sort` / `match_mode` 不在此列——它们只改变顺序与匹配方式，不改变「这一页是哪国」的语义。
 */
const OTHER_FILTER_KEYS = [
  "q",
  "deadline_from",
  "deadline_to",
  "deadline_within_days",
  "notice_type",
  "featured",
  "budget_min",
  "budget_max",
  "commodity",
] as const;

type SearchParamsRecord = Record<string, string | string[] | undefined>;

/**
 * 判定这一页算不算「国别页」，是则返回 ISO2 码。
 *
 * [2026-12-05] 只认 ISO2 码，不再把国家名归一进来。国家筛选已全链路统一用码
 * （下拉框 / URL / sitemap / canonical），带名字的旧链接搜索侧会直接返回空结果；
 * 若这里仍按名字生成国别标题，会出现「标题写着韩国、结果 0 条」的自相矛盾。
 * 只校验形态、不查库，避免 generateMetadata 多一次 DB 往返。
 */
function soleCountryOf(params: SearchParamsRecord): string | null {
  if (OTHER_FILTER_KEYS.some((key) => params[key])) return null;
  const raw = params.country;
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  return /^[A-Za-z]{2}$/.test(s) ? s.toUpperCase() : null;
}

/** 国别化 metadata 的标题后缀：根 layout 的 title.template 会把站名拼在前面 */
const countryTitle = (nameZh: string) => `${nameZh}政府采购与招标公告`;

/**
 * URL 查询参数 → 首屏直出参数。
 *
 * 键名与客户端 `fetchUnifiedSearch` 同名（q / country / deadlineFrom…），
 * 保证 SSR 直出与客户端翻页取数是同一套筛选语义，不再出现「首屏全球、水合后筛选」。
 */
function filtersFromParams(params: SearchParamsRecord): ProcurementInitialFilters {
  const str = (key: string): string | undefined => {
    const value = params[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const num = (key: string): number | undefined => {
    const value = Number(str(key));
    return Number.isFinite(value) ? value : undefined;
  };

  const filters: ProcurementInitialFilters = {};
  const q = str("q");
  if (q) filters.q = q;
  const country = str("country");
  if (country) filters.country = country;
  const deadlineFrom = str("deadline_from");
  if (deadlineFrom) filters.deadlineFrom = deadlineFrom;
  const deadlineTo = str("deadline_to");
  if (deadlineTo) filters.deadlineTo = deadlineTo;
  const within = num("deadline_within_days");
  if (within) filters.deadlineWithinDays = within;
  const noticeType = str("notice_type");
  if (noticeType) filters.noticeType = noticeType;
  if (str("featured") === "1") filters.featured = true;
  const budgetMin = num("budget_min");
  if (budgetMin !== undefined) filters.budgetMin = budgetMin;
  const budgetMax = num("budget_max");
  if (budgetMax !== undefined) filters.budgetMax = budgetMax;
  const commodity = str("commodity");
  if (commodity) filters.commodityPath = commodity;
  const sort = str("sort");
  if (sort) filters.sort = sort;
  const matchMode = str("match_mode");
  if (matchMode) filters.matchMode = matchMode;
  return filters;
}

const BASE_METADATA: Metadata = {
  // 只写页面名：网站名由根 layout 的 title.template 拼在首位
  title: "全球采购公告搜索",
  description:
    "云境·国际采购平台：搜索联合国机构、各国政府及国际组织的招标与采购公告，支持按国家、行业（品目分类）、机构筛选。",
  openGraph: {
    title: BROWSER_TITLE.zh,
    description: "联合国、世界银行、各国政府招标信息一站式搜索，按国家/行业/机构精准筛选。",
    url: absoluteUrl("/procurement"),
    type: "website",
    siteName: "云境·国际采购平台",
    images: [DEFAULT_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: BROWSER_TITLE.zh,
    description: "联合国、世界银行、各国政府招标信息一站式搜索，按国家/行业/机构精准筛选。",
    images: [DEFAULT_OG_IMAGE.url],
  },
  alternates: {
    canonical: absoluteUrl("/procurement"),
    // 全站单语（ADR-0024）：/en 已下线，仅保留 zh-CN 与 x-default
    languages: {
      "zh-CN": absoluteUrl("/procurement"),
      "x-default": absoluteUrl("/procurement"),
    },
  },
};

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}): Promise<Metadata> {
  const code = soleCountryOf(await searchParams);
  if (!code) return BASE_METADATA;

  const nameZh = countryName(code, "zh");
  const nameEn = countryName(code, "en");
  if (!nameZh || !nameEn) return BASE_METADATA;

  // 取值用国家码（PS/CD 例外给标准名，见 country-slug）：站内所有国别链接与 canonical 逐字一致
  const url = absoluteUrl(`/procurement?country=${encodeURIComponent(countryParam(code))}`);
  const title = countryTitle(nameZh);
  const description = `浏览 ${nameZh}（${nameEn}）当前有效的政府采购、联合国机构与国际组织招标公告，可按品目、采购方式、预算与截止时间筛选。公告内容以采购机构官方原文为准。`;

  return {
    title,
    description,
    // 只声明自身：英文站的国别筛选并没有对应页面，声明 en 会制造悬空 hreflang
    alternates: { canonical: url },
    openGraph: {
      title: `${title} | 云境·国际采购平台`,
      description,
      url,
      type: "website",
      siteName: "云境·国际采购平台",
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [DEFAULT_OG_IMAGE.url],
    },
  };
}

/**
 * 国别页的 CollectionPage + ItemList 结构化数据。
 *
 * 只描述页面上**已经存在**的东西：页面标题里的国别名、canonical URL、服务端直出的前 10 条公告。
 * 不承载任何统计字段（在挂量/截止量/采购类型/主要采购方）——那些数据要么页面上有，
 * 要么就不该出现在 JSON 里；不能为了补结构化数据反过来往页面加区块。
 */
function buildCountryJsonLd(
  nameZh: string,
  code: string,
  initial: SearchResultsInitial,
  url: string
): string {
  const payload = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `${nameZh}政府采购与招标公告`,
    url,
    about: { "@type": "Place", name: nameZh, addressCountry: code },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: initial.total,
      itemListElement: initial.items.slice(0, 10).map((item, index) => ({
        "@type": "ListItem",
        position: index + 1,
        url: absoluteUrl(`/procurement/notice/${item.id}`),
        name: item.titleOrig,
      })),
    },
  };
  return JSON.stringify(payload).replace(/</g, "\\u003c");
}

/**
 * 首屏统计与客户端「有效公告总数」使用同一份服务/缓存口径。
 * 不把 Meili 搜索总数当作「库存活跃数」的占位值：索引是最终一致，
 * 在重建/增量同步窗口会与数据库 COUNT 出现短暂差异。
 */
async function loadInitialListingStats(): Promise<ListingStats | undefined> {
  try {
    const pool = getContext().dbPool;
    const [stats, daily] = await Promise.all([
      getNoticeStats(pool),
      getNoticeDailyNew(pool),
    ]);
    return {
      active: stats.active,
      todayNew: daily.todayNew,
      yesterdayNew: daily.yesterdayNew,
      deadlineIn30d: stats.deadlineIn30d,
      withOriginalDocs: stats.withOriginalDocs,
    };
  } catch (err) {
    console.warn("[procurement] 首屏统计加载失败，将由客户端重试:", (err as Error).message);
    return undefined;
  }
}

export default async function ProcurementPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const params = await searchParams;
  const code = soleCountryOf(params);
  const nameZh = code ? countryName(code, "zh") : "";

  // 首屏按 URL 的全部筛选项直出（q / 国别 / 截止 / 类型 / 预算 / 品目 / 排序），
  // 与客户端 fetchUnifiedSearch 同一套参数：否则 ?q=xxx 先直出全球最新一屏，
  // 水合后才跳成筛选结果（首页热词点击就是这个入口）。
  //
  // ★ 两次查询互不依赖，必须并行：串行会把两次库往返叠成两倍首屏耗时
  //   （实测远端库单次往返 ~1.4s 时，页面从 3.0s 降到 1.5s）。
  const [initialResults, countryMaps, initialListingStats] = await Promise.all([
    loadProcurementInitial(filtersFromParams(params)),
    // ★ 国名映射 SSR 快照（2026-11-27 水合修复）：alias-store 带 TTL 内存缓存，
    // 非首调基本零成本；经 props 进 PageClient 灌共享缓存，SSR 与客户端首帧的国名逐字一致。
    buildCountryNameMaps(getContext().dbPool),
    loadInitialListingStats(),
  ]);

  const jsonLd =
    code && nameZh && initialResults
      ? buildCountryJsonLd(
          nameZh,
          code,
          initialResults,
          absoluteUrl(`/procurement?country=${encodeURIComponent(countryParam(code))}`)
        )
      : null;

  return (
    <>
      {jsonLd ? (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      ) : null}
      <PageClient
        initialResults={initialResults}
        initialListingStats={initialListingStats}
        countryMaps={countryMaps}
      />
    </>
  );
}

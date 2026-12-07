/**
 * /procurement 首屏服务端数据
 *
 * @description 供 ISR 页面直出默认查询的第一页公告，让 AI/爬虫在不执行 JS 时
 *              也能在 HTML 里读到公告标题、国家、截止时间等事实。
 *              构建阶段无数据库，直接返回 undefined（页面仍可构建）。
 *
 *              2026-11-28：首屏此前只认 `country`，带 `q`/截止/类型/预算/品目/排序
 *              的 URL 直出的仍是「全球最新 10 条」，客户端水合前会先闪一屏未筛选结果
 *              （首页热词 `?q=xxx` 是最常见入口）。现在按 URL 参数原样透传给
 *              `searchUnified`，与客户端 `fetchUnifiedSearch` 同一套参数口径。
 */
import "server-only";
import { getPool } from "@/lib/db/pool";
import { searchUnified } from "@/lib/services/search-orchestrator";
import { extractAnyQueryTerms } from "@/lib/services/notice-v2/any-match";
import { hasAdvancedSyntax } from "@/shared/utils/advanced-syntax";
import type { NoticeCardDto } from "@/types/notice-api";
import type { SearchResultsInitial } from "@/features/procurement/hooks/search/useSearchResults";

/** URL 筛选项（与客户端 fetchUnifiedSearch 入参同名，SSR/CSR 共用一套语义） */
export interface ProcurementInitialFilters {
  q?: string;
  country?: string;
  deadlineFrom?: string;
  deadlineTo?: string;
  deadlineWithinDays?: number;
  noticeType?: string;
  featured?: boolean;
  budgetMin?: number;
  budgetMax?: number;
  budgetCurrency?: string;
  commodityPath?: string;
  sort?: string;
  matchMode?: string;
}

export async function loadProcurementInitial(
  filters: ProcurementInitialFilters = {},
): Promise<SearchResultsInitial | undefined> {
  if (process.env.NEXT_PHASE === "phase-production-build") return undefined;
  // 高级语法（-排除 / "短语"）是否生效取决于客户端登录态与 advanced_keyword_search 权益：
  // 服务端首屏不知道权益，直接用原 q 直出会与客户端降级后的结果不一致（匿名先看 5,785
  // 条、水合后变 10,013 条）。这类 URL 本身就被 X-Robots noindex，跳过首屏直出，
  // 交给客户端权益感知的 /api/notices/unified-search。
  if (filters.q && hasAdvancedSyntax(filters.q)) return undefined;
  // any 的并集计数是 2^N 次检索：5 个词以上在首屏会明显拖慢 TTFB（8 词约 1.2s），
  // 超过 4 个词也跳过直出，让客户端先出骨架再算。
  if (
    filters.matchMode === "any" &&
    extractAnyQueryTerms(filters.q ?? "").terms.length > 4
  ) {
    return undefined;
  }
  try {
    const result = await searchUnified(getPool(), {
      mode: "default",
      page: 1,
      pageSize: 10,
      sort: filters.sort ?? "latest",
      locale: "zh",
      ...filters,
    });
    const items = result.items as unknown as NoticeCardDto[];
    // 匿名首屏：不携带译文，保持与 /api/notices/unified-search 同口径
    for (const item of items) item.titleZh = null;
    return { items, total: result.total, pageSize: result.pageSize };
  } catch (err) {
    console.error("[procurement] 首屏直出取数失败:", (err as Error).message);
    return undefined;
  }
}

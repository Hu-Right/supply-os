/**
 * 搜索结果数据加载 Hook
 * Search Results Data Loading Hook
 *
 * @module features/procurement/hooks/search/useSearchResults
 */
import { useState, useEffect, useRef } from "react";
import { useLocale } from "@/core/i18n";
import { calcTotalPages } from "@/shared/constants/pagination";
import type { NoticeItem } from "../../types";
import type { NoticeCardDto } from "@/types/notice-api";
import { toNoticeItemView } from "../../api/noticeCardAdapter";
import { fetchUnifiedSearch } from "../../api";
import { NOTICE_PAGE_SIZE } from "../../constants";
import type { SearchQuery } from "./useSearchQuery";

export interface SearchResultsInitial {
  items: NoticeCardDto[];
  total: number;
  pageSize: number;
}

export interface SearchResultsOptions {
  query: SearchQuery;
  page: number;
  /** 登录态参与依赖：行业墙按订阅大类收窄，换账号/登录后必须重取 */
  userId: number | undefined;
  variantRef: { current: string | undefined };
  /** 服务端直出首屏（默认查询）；有值时跳过首次客户端请求，登录态变化仍会重取 */
  initial?: SearchResultsInitial;
}

export interface SearchResults {
  items: NoticeItem[];
  total: number;
  matchRelaxed: boolean;
  serverPageSize: number;
  totalPages: number;
  loading: boolean;
  error: string;
  setError: (message: string) => void;
}

export function useSearchResults(options: SearchResultsOptions): SearchResults {
  const { query, page, userId, variantRef, initial } = options;
  const { locale, t } = useLocale();

  const [items, setItems] = useState<NoticeItem[]>(() => (initial?.items ?? []).map(toNoticeItemView));
  const [total, setTotal] = useState(initial?.total ?? 0);
  const [matchRelaxed, setMatchRelaxed] = useState(false);
  const [serverPageSize, setServerPageSize] = useState(initial?.pageSize ?? NOTICE_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  /**
   * 是否跳过首次客户端取数（用服务端直出结果当首帧）。
   *
   * 2026-11-28 修复：服务端直出只覆盖「国别 + 最新排序 + 第 1 页」这一种查询
   * （`loadProcurementInitial(country)`）。此前只要 `initial` 存在就跳过首次取数，
   * 于是 `/procurement?q=xxx`（首页热词、Hero 搜索都是这个入口）会停在服务端直出的
   * 全球最新列表上——搜索框里词是有的、结果是没筛的。现在只有「URL 确实没有超出
   * 直出范围的条件」才跳过；带 q / 关键词 / 截止 / 类型 / 预算 / 品目 / 非默认排序
   * 或非首页时，一律照常发请求。
   */
  const initialCoversUrl =
    !query.activeQ &&
    !query.activeFrom &&
    !query.activeTo &&
    !query.activeWindow &&
    !query.activeNoticeType &&
    !query.activeFeatured &&
    !query.activeBudgetMin &&
    !query.activeBudgetMax &&
    !query.activeCommodity &&
    query.activeSort === "latest" &&
    page === 1;
  const skipInitialFetchRef = useRef(Boolean(initial) && initialCoversUrl);

  const noticesRequestSeq = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const timeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 本地 MySQL 降级（MEILI_ENABLED=off / 隧道）冷查询可到 10~20s；
  // 15s 会在服务端即将返回时先 abort，表现为“搜索超时”。给足冷路径预算。
  const SEARCH_TIMEOUT_MS = 30_000;

  const totalPages = calcTotalPages(total, serverPageSize);

  const prevUserIdForFetchRef = useRef<number | undefined>(userId);
  const prevSearchKeyForSkipRef = useRef<string>("");
  // F2 优化：跟踪上一次 searchKey，用于判断是否为纯翻页操作
  const prevSearchKeyForDebounceRef = useRef<string>("");

  useEffect(() => {
    if (skipInitialFetchRef.current) {
      skipInitialFetchRef.current = false;
      prevUserIdForFetchRef.current = userId;
      // ★ 不记录 searchKey（2026-11-27 翻页修复）：首帧跳过只代表「本次渲染用服务端
      // 直出数据」，不代表筛选条件已取过。旧写法把 searchKey 记成已取，纯翻页
      // （page 变、searchKey 不变）会被下方守卫吞掉——服务端直出页（SEO/GEO）
      // 从 81d6fedc 起翻页永远不发请求。置空让下一次 effect 正常走取数路径。
      prevSearchKeyForSkipRef.current = "";
      prevSearchKeyForDebounceRef.current = "";
      return;
    }
    const searchKeyUnchanged = prevSearchKeyForSkipRef.current === query.searchKey;
    // 账号切换必须重取：行业墙按订阅大类收窄，登录前后可见集合不同
    const userChanged = prevUserIdForFetchRef.current !== userId;
    // 不再单独跟踪最深类目 id：五级下拉已改为 URL 事实源，而 searchKey 已含
    // code_id / group / commodity 三项 ⇒ 再留一份局部状态只会出现「URL 与组件态两个真相」。
    if (!userChanged && searchKeyUnchanged) {
      return;
    }
    // F2 优化：筛选条件未变 = 纯翻页/排序操作，跳过防抖立即发出
    const isFilterChange = prevSearchKeyForDebounceRef.current !== query.searchKey;
    const debounceMs = isFilterChange ? 150 : 0;
    prevUserIdForFetchRef.current = userId;
    prevSearchKeyForSkipRef.current = query.searchKey;
    prevSearchKeyForDebounceRef.current = query.searchKey;

    abortControllerRef.current?.abort();
    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const requestSeq = noticesRequestSeq.current + 1;
    noticesRequestSeq.current = requestSeq;
    setLoading(true);
    setError("");
    setMatchRelaxed(false);

    debounceTimerRef.current = setTimeout(() => {
      timeoutTimerRef.current = setTimeout(() => {
        if (requestSeq === noticesRequestSeq.current && !controller.signal.aborted) {
          controller.abort();
          setLoading(false);
          setError(t("procurement_searchTimeout"));
        }
      }, SEARCH_TIMEOUT_MS);

      // 重构方案 §4：单一端点统一调用；数据源扩展（推荐/行业匹配）已随行业偏好下线收敛为一种
      const request = fetchUnifiedSearch({
        mode: "default",
        page,
        pageSize: NOTICE_PAGE_SIZE,
        commodityPath: query.activeCommodity || undefined,
        q: query.activeQ || undefined,
        country: query.activeCountry || undefined,
        deadlineFrom: query.activeFrom || undefined,
        deadlineTo: query.activeTo || undefined,
        deadlineWithinDays: query.activeWindow ? Number(query.activeWindow) : undefined,
        noticeType: query.activeNoticeType || undefined,
        featured: query.activeFeatured || undefined,
        budgetMin: query.activeBudgetMin ? Number(query.activeBudgetMin) : undefined,
        budgetMax: query.activeBudgetMax ? Number(query.activeBudgetMax) : undefined,
        budgetCurrency: query.activeBudgetCurrency || undefined,
        sort: query.activeSort,
        locale,
        matchMode: query.activeMatchMode,
      }, controller.signal);

      request
        .then((json) => {
          if (requestSeq !== noticesRequestSeq.current) return;
          if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
          // 分页元数据只认 page_size（服务端已不双发 pageSize；同值别名就是 camel↔snake 桥）。
          const nextPageSize = Number(json.page_size || NOTICE_PAGE_SIZE);
          variantRef.current = typeof json.variant === "string" ? json.variant : undefined;
          setItems(Array.isArray(json.items) ? json.items.map(toNoticeItemView) : []);
          setTotal(Number(json.total || 0));
          setMatchRelaxed(json.matchRelaxed === true);
          setServerPageSize(nextPageSize);
        })
        .catch((err) => {
          if (requestSeq !== noticesRequestSeq.current) return;
          if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
          if (err?.name === "AbortError" || controller.signal.aborted) return;
          setError(t("procurement_loadFailed"));
        })
        .finally(() => {
          if (requestSeq === noticesRequestSeq.current) {
            setLoading(false);
          }
        });
    }, debounceMs);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
      controller.abort();
      prevSearchKeyForSkipRef.current = "";
      prevSearchKeyForDebounceRef.current = "";
    };
  }, [page, query, locale, userId, t, variantRef]);

  // 分页预取（统一端点）
  // [2026-10-30 翻页成对卡顿修复] 预取窗口从「仅 page+1」改为 page+1 / page+2 两页：
  //   只向前一页时，命中客户端缓存的那一跳不会再产出新的预取（其实会，但与
  //   主请求的 abort/去重同帧交错，实测下来晚于用户点击），于是链条每两跳断一次 ——
  //   用户感知为「1-2、3-4、5-6 成对快，其余长加载」。多留一页余量后，缓存命中那一跳
  //   也有已热的下一页可用，链条不再断。
  // [去重] 本 effect 依赖 query/t 等引用，重渲染会重放整段副作用（实测同一页被预取
  //   5+ 次）；同一条件集内每页只预取一次，条件/语言变化（effect 重挂载）时重新开放。
  const prefetchedRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    prefetchedRef.current.clear();
  }, [query, locale, page]);
  useEffect(() => {
    if (loading || items.length === 0 || page >= totalPages) return;
    const baseParams = {
      mode: "default" as const,
      pageSize: NOTICE_PAGE_SIZE,
      commodityPath: query.activeCommodity || undefined,
      q: query.activeQ || undefined,
      country: query.activeCountry || undefined,
      deadlineFrom: query.activeFrom || undefined,
      deadlineTo: query.activeTo || undefined,
      deadlineWithinDays: query.activeWindow ? Number(query.activeWindow) : undefined,
      noticeType: query.activeNoticeType || undefined,
      featured: query.activeFeatured || undefined,
      budgetMin: query.activeBudgetMin ? Number(query.activeBudgetMin) : undefined,
      budgetMax: query.activeBudgetMax ? Number(query.activeBudgetMax) : undefined,
      budgetCurrency: query.activeBudgetCurrency || undefined,
      sort: query.activeSort,
      locale,
      matchMode: query.activeMatchMode,
    };
    for (const offset of [1, 2]) {
      const nextPage = page + offset;
      if (nextPage > totalPages) break;
      if (prefetchedRef.current.has(nextPage)) continue;
      prefetchedRef.current.add(nextPage);
      fetchUnifiedSearch({ ...baseParams, page: nextPage })
        .catch((e) => { console.warn("[useSearchResults] prefetch failed (non-critical):", e); });
    }
  }, [page, totalPages, items.length, loading, userId, query, locale]);

  return {
    items,
    total,
    matchRelaxed,
    serverPageSize,
    totalPages,
    loading,
    error,
    setError,
  };
}


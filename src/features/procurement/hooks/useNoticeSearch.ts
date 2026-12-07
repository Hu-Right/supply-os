/**
 * 公采公告搜索 Hook — 编排入口
 * Notice Search Hook — Orchestration Entry
 *
 * @module features/procurement/hooks/useNoticeSearch
 * @description 采购公告列表的搜索栏 + URL 参数事实源 + 分页 + 多维过滤状态，
 *              以及 fetchUnifiedSearch 数据源编排。子模块职责：
 *              - useSearchFormState（表单草稿）
 *              - useSearchQuery（URL 参数事实源）
 *              - useSearchActions（搜索动作）
 *              - useSearchResults（列表数据加载）
 */
import { useEffect, useRef } from "react";
import { clearApiCache } from "@/core/http";
import type { NoticeItem } from "../types";
import type { TermRow } from "@/shared/utils/advanced-syntax";
import { useSearchDropdowns } from "./useSearchDropdowns";
import { useSearchFormState } from "./search/useSearchFormState";
import { useSearchQuery } from "./search/useSearchQuery";
import { useSearchActions, type SearchActions } from "./search/useSearchActions";
import { useSearchResults, type SearchResultsInitial } from "./search/useSearchResults";
import type { CountryFilterItem } from "@/shared/filters/CountryFilter";

export interface UseNoticeSearchOptions {
  userId: number | undefined;
  page: number;
  setPage: (page: number) => void;
  variantRef: { current: string | undefined };
  onClear?: () => void;
  initialResults?: SearchResultsInitial;
}

export interface UseNoticeSearchReturn {
  query: {
    activeQ: string;
    activeCountry: string;
    activeFrom: string;
    activeTo: string;
    activeSort: "deadline" | "latest" | "deadline_farthest";
    activeWindow: string;
    activeNoticeType: string;
    activeFeatured: boolean;
    activeBudgetMin: string;
    activeBudgetMax: string;
    /** 预算筛选币种（ISO 4217）；金额按该币种原值比较，不做汇率换算 */
    activeBudgetCurrency: string;
    /** 品目树筛选键（五级下拉第二~五级，URL commodity） */
    activeCommodity: string;
    hasSearch: boolean;
    searchKey: string;
  };
  form: {
    qInput: string;
    setQInput: (value: string) => void;
    countryInput: string;
    setCountryInput: (value: string) => void;
    fromInput: string;
    setFromInput: (value: string) => void;
    toInput: string;
    setToInput: (value: string) => void;
    windowInput: string;
    setWindowInput: (value: string) => void;
    noticeTypeInput: string;
    setNoticeTypeInput: (value: string) => void;
    termRows: TermRow[];
    addRow: () => void;
    removeRow: (id: number) => void;
    replaceRows: (rows: TermRow[]) => void;
    setRowTerm: (id: number, term: string) => void;
    setRowMode: (id: number, mode: "include" | "exclude" | "phrase") => void;
    matchMode: "all" | "any";
    setMatchMode: (mode: "all" | "any") => void;
  };
  result: {
    countries: CountryFilterItem[];
    items: NoticeItem[];
    total: number;
    matchRelaxed: boolean;
    serverPageSize: number;
    totalPages: number;
    loading: boolean;
    error: string;
    setError: (message: string) => void;
  };
  /**
   * 搜索动作：从 useSearchActions 导出的 SearchActions 派生，不在此手抄签名（手抄会随签名演进形成漂移）。
   * markUserSubmitted 是内部门控标记，不对外暴露；用 Omit 而非 Pick 的理由是：
   * 以后给 SearchActions 新增动作而忘了在此暴露时，类型会直接报错而不是静默漏掉。
   */
  actions: Omit<SearchActions, "markUserSubmitted">;
}

export function useNoticeSearch(options: UseNoticeSearchOptions): UseNoticeSearchReturn {
  const { userId, page, setPage, variantRef, onClear, initialResults } = options;
  const { countries } = useSearchDropdowns();

  // 子 hooks
  const form = useSearchFormState();
  const query = useSearchQuery();
  const actions = useSearchActions({
    inputs: form.inputs,
    query,
    setPage,
    clearForm: form.clear,
    onClear,
  });
  const results = useSearchResults({
    query,
    page,
    userId,
    variantRef,
    initial: initialResults,
  });

  // URL 外部变化时同步表单草稿（syncFromUrl 已由 useSearchFormState 稳定化）
  const { syncFromUrl } = form;
  useEffect(() => {
    syncFromUrl({
      q: query.activeQ,
      country: query.activeCountry,
      from: query.activeFrom,
      to: query.activeTo,
      window: query.activeWindow,
      noticeType: query.activeNoticeType,
      matchMode: query.activeMatchMode,
    });
  }, [
    syncFromUrl,
    query.activeQ,
    query.activeCountry,
    query.activeFrom,
    query.activeTo,
    query.activeWindow,
    query.activeNoticeType,
    query.activeMatchMode,
  ]);

  // 组件挂载时立即从 URL 同步表单状态
  useEffect(() => {
    form.syncFromUrl({
      q: query.activeQ,
      country: query.activeCountry,
      from: query.activeFrom,
      to: query.activeTo,
      window: query.activeWindow,
      noticeType: query.activeNoticeType,
      matchMode: query.activeMatchMode,
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 搜索条件变化时重置分页
  const prevSearchKeyRef = useRef(query.searchKey);
  useEffect(() => {
    if (prevSearchKeyRef.current === query.searchKey) return;
    prevSearchKeyRef.current = query.searchKey;
    setPage(1);
  }, [query.searchKey, setPage]);

  // 账号切换时主动清除缓存（前缀覆盖旧端点与 unified-search 两类缓存键）
  const prevUserIdForCacheRef = useRef(userId);
  useEffect(() => {
    if (prevUserIdForCacheRef.current !== userId) {
      prevUserIdForCacheRef.current = userId;
      clearApiCache("/api/notices");
    }
  }, [userId]);

  return {
    query: {
      activeQ: query.activeQ,
      activeCountry: query.activeCountry,
      activeFrom: query.activeFrom,
      activeTo: query.activeTo,
      activeSort: query.activeSort,
      activeWindow: query.activeWindow,
      activeNoticeType: query.activeNoticeType,
      activeFeatured: query.activeFeatured,
      activeBudgetMin: query.activeBudgetMin,
      activeBudgetMax: query.activeBudgetMax,
      activeBudgetCurrency: query.activeBudgetCurrency,
      activeCommodity: query.activeCommodity,
      hasSearch: query.hasSearch,
      searchKey: query.searchKey,
    },
    form: {
      qInput: form.inputs.qInput,
      setQInput: form.setters.setQInput,
      countryInput: form.inputs.countryInput,
      setCountryInput: form.setters.setCountryInput,
      fromInput: form.inputs.fromInput,
      setFromInput: form.setters.setFromInput,
      toInput: form.inputs.toInput,
      setToInput: form.setters.setToInput,
      windowInput: form.inputs.windowInput,
      setWindowInput: form.setters.setWindowInput,
      noticeTypeInput: form.inputs.noticeTypeInput,
      setNoticeTypeInput: form.setters.setNoticeTypeInput,
      termRows: form.inputs.termRows,
      addRow: form.setters.addRow,
      removeRow: form.setters.removeRow,
      replaceRows: form.setters.replaceRows,
      setRowTerm: form.setters.setRowTerm,
      setRowMode: form.setters.setRowMode,
      matchMode: form.inputs.matchMode,
      setMatchMode: form.setters.setMatchMode,
    },
    result: {
      countries,
      items: results.items,
      total: results.total,
      matchRelaxed: results.matchRelaxed,
      serverPageSize: results.serverPageSize,
      totalPages: results.totalPages,
      loading: results.loading,
      error: results.error,
      setError: results.setError,
    },
    actions: {
      applySearch: actions.applySearch,
      clearSearch: actions.clearSearch,
      toggleFeatured: actions.toggleFeatured,
      setCommodityLevel: actions.setCommodityLevel,
    },
  };
}

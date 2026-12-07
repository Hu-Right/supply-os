/**
 * 搜索动作 Hook
 * Search Actions Hook
 *
 * @module features/procurement/hooks/search/useSearchActions
 */
import { useCallback, useRef } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { clearApiCache } from "@/core/http";
import { composeQ, type TermRow } from "@/shared/utils/advanced-syntax";
import { commodityNodeChain } from "@/shared/constants/commodity-code";
import type { SearchFormInputs } from "./useSearchFormState";
import type { SearchQuery } from "./useSearchQuery";

export interface SearchActionsOptions {
  inputs: SearchFormInputs;
  query: SearchQuery;
  setPage: (page: number) => void;
  clearForm: () => void;
  onClear?: () => void;
}

/**
 * 提交时的草稿覆盖项。
 * form 的 dispatch 是异步的：刚 replaceRows / setMatchMode 就立即 applySearch，
 * 函数内读到的 inputs 仍是旧快照，会把刚改的草稿丢在 URL 外。
 * 因此「改状态 + 立刻查」的动作（如选词组即搜索）必须把新草稿显式传进来。
 */
export interface SearchOverrides {
  qInput?: string;
  termRows?: TermRow[];
  matchMode?: "all" | "any";
  /** 预算草稿（空串表示清空）；金额按所选币种原值比较，不做汇率换算 */
  budgetMin?: string;
  budgetMax?: string;
  budgetCurrency?: string;
}

export interface SearchActions {
  applySearch: (
    sortOverride?: "deadline" | "latest" | "deadline_farthest",
    overrides?: SearchOverrides,
  ) => void;
  clearSearch: () => void;
  toggleFeatured: () => void;
  /** 五级下拉某一层选中（0~4 = 大类/中类/小类/子类/品目；key 骨架节点码，空串 = 清空该层）*/
  setCommodityLevel: (level: number, key: string) => void;
  markUserSubmitted: () => void;
}

/** 将 Record 构建为 URL 查询字符串 */
function buildQs(params: Record<string, string>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v) sp.set(k, v);
  }
  return sp.toString();
}

export function useSearchActions(options: SearchActionsOptions): SearchActions {
  const {
    inputs,
    query,
    setPage,
    clearForm,
    onClear,
  } = options;
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const userSubmittedRef = useRef(false);

  const markUserSubmitted = useCallback(() => {
    userSubmittedRef.current = true;
  }, []);

  const applySearch = useCallback((
    sortOverride?: "deadline" | "latest" | "deadline_farthest",
    overrides?: SearchOverrides,
  ) => {
    userSubmittedRef.current = true;
    clearApiCache("/api/notices");

    const next: Record<string, string> = {};
    // 草稿来源：优先取显式覆盖（适用于刚 dispatch 完就提交的场景），否则取当前表单快照
    const qInput = overrides?.qInput ?? inputs.qInput;
    const termRows = overrides?.termRows ?? inputs.termRows;
    const matchMode = overrides?.matchMode ?? inputs.matchMode;
    // 高级关键词行合成：主关键词 + 包含/排除/短语行 → q（与 Task 2 共享语法一致，服务端截断 200）
    const composedQ = composeQ(qInput, termRows);
    if (composedQ) next.q = composedQ;
    if (inputs.countryInput) next.country = inputs.countryInput;
    if (inputs.fromInput) next.deadline_from = inputs.fromInput;
    if (inputs.toInput) next.deadline_to = inputs.toInput;
    if (inputs.windowInput) next.deadline_within_days = inputs.windowInput;
    if (inputs.noticeTypeInput.trim()) next.notice_type = inputs.noticeTypeInput.trim();
    if (query.activeFeatured) next.featured = "1";
    // 五级下拉的品目路径（传 L1 码即大类筛选）仍从 URL 事实源携带，否则重新搜索会静默丢筛选
    if (query.activeCommodity) next.commodity = query.activeCommodity;
    // 预算草稿来自表单；未显式覆盖时沿用 URL 事实源，避免重新搜索静默丢筛选。
    // 金额只做「同币种原值」比较，不做任何汇率换算。
    const budgetMin = overrides?.budgetMin !== undefined ? overrides.budgetMin : query.activeBudgetMin;
    const budgetMax = overrides?.budgetMax !== undefined ? overrides.budgetMax : query.activeBudgetMax;
    const budgetCurrency = overrides?.budgetCurrency !== undefined ? overrides.budgetCurrency : query.activeBudgetCurrency;
    if (budgetMin) next.budget_min = budgetMin;
    if (budgetMax) next.budget_max = budgetMax;
    if (budgetMin || budgetMax) next.budget_currency = budgetCurrency || "USD";
    // 匹配模式：仅显式选 any（任一命中）时写入 URL，默认 all 不写（保持 URL 简洁）
    if (matchMode === "any") next.match_mode = "any";
    const sortValue = sortOverride ?? query.activeSort;
    if (sortValue !== "latest") next.sort = sortValue;
    setPage(1);
    const qs = buildQs(next);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [inputs, query, setPage, router, pathname]);

  const toggleFeatured = useCallback(() => {
    const next = new URLSearchParams(searchParams ?? undefined);
    if (query.activeFeatured) next.delete("featured");
    else next.set("featured", "1");
    setPage(1);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [searchParams, query.activeFeatured, setPage, router, pathname]);

  /**
   * 五级下拉的任一层选中入 URL（URL 是唯一事实源，0~4 = 大类/中类/小类/子类/品目）。
   * commodity 的值就是骨架节点码（UGT-…），与公告侧 backbone_path 同口径，可直接当筛选键；
   * 2026-10-15 G 码退役后五级全写同一个参数——选 L1（UGT-xx）即大类筛选。
   * 清空某一层：回退到它最近的已选祖先（码变短），清空大类则整个退出品目筛选。
   */
  const setCommodityLevel = useCallback((level: number, key: string) => {
    const next = new URLSearchParams(searchParams ?? undefined);
    // 清空某层时回退到当前路径在该层的最近祖先（码前缀），清空大类则整个退出品目筛选
    const fallback = level > 0 ? commodityNodeChain(query.activeCommodity)[level - 1] || "" : "";
    const effective = key || fallback;
    if (effective) next.set("commodity", effective);
    else next.delete("commodity");
    setPage(1);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [searchParams, query.activeCommodity, setPage, router, pathname]);

  const clearSearch = useCallback(() => {
    clearForm();
    onClear?.();
    setPage(1);
    router.replace(pathname, { scroll: false });
    userSubmittedRef.current = true;
    clearApiCache("/api/notices");
  }, [clearForm, setPage, router, pathname, onClear]);

  return {
    applySearch,
    clearSearch,
    toggleFeatured,
    setCommodityLevel,
    markUserSubmitted,
  };
}

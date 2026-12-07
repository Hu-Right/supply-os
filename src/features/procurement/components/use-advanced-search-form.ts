"use client";

/**
 * 高级搜索面板的表单编排（关键词 chip / 预算 / 提交 / 词组）
 *
 * @module features/procurement/components/use-advanced-search-form
 * @description 从 AdvancedSearchPanel 拆出：草稿 chip、包含/排除/短语模式、预算输入、
 *              提交前权益闸与词组整组替换。渲染层只读返回值。
 */
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import {
  MAX_KEYWORD_ROWS,
  composeQ,
  hasAdvancedSyntax,
  type TermMode,
  type TermRow,
} from "@/shared/utils/advanced-syntax";
import { MODE_CYCLE } from "./advanced-search/constants";
import type { SearchOverrides } from "@/features/procurement/hooks/search/useSearchActions";

interface AdvanceSearchForm {
  termRows: TermRow[];
  replaceRows: (rows: TermRow[]) => void;
  removeRow: (id: number) => void;
  setMatchMode: (mode: "all" | "any") => void;
  qInput: string;
}

export interface UseAdvancedSearchFormParams {
  form: AdvanceSearchForm;
  t: (key: string, params?: Record<string, string | number>) => string;
  applySearch: (
    sortOverride?: "deadline" | "latest" | "deadline_farthest",
    overrides?: SearchOverrides,
  ) => void;
  filtersOpen: boolean;
  toggleFilters: () => void;
  advancedSearchEntitled: boolean;
  setGate: (gate: "advanced" | "kwlib" | null) => void;
  handleRowMode: (rowId: number, mode: TermMode) => void;
  /** URL 上已有的预算草稿：回填输入框，避免刷新后显示空、筛选却仍生效 */
  initialBudget?: { min?: string; max?: string; currency?: string };
}

export function useAdvancedSearchForm(params: UseAdvancedSearchFormParams) {
  const { form, t, applySearch, filtersOpen, toggleFilters, advancedSearchEntitled, setGate, handleRowMode } = params;
  // ── 关键词 chip 输入（方案 B）───
  const [draft, setDraft] = useState("");

  // 只渲染非空行：空占位行本就参与不了 composeQ（其内部跳过空串），chip 形态下直接不显示
  const chips = useMemo(() => form.termRows.filter((r) => r.term.trim() !== ""), [form.termRows]);

  /**
   * 提交草稿为「包含」chip：按中英文逗号切分（支持一次粘贴一串）、大小写不敏感去重、
   * 受 MAX_KEYWORD_ROWS 上限约束。走 replace_rows 单次 dispatch（与 pickGroup 同口径），
   * 规避「先 add_row 再拿新 id」的时序问题；空占位行在此被自然丢弃。
   */
  const commitTerms = useCallback(
    (raw: string) => {
      const parts = raw.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) return;
      const kept: TermRow[] = form.termRows.filter((r) => r.term.trim() !== "");
      for (const term of parts) {
        if (kept.length >= MAX_KEYWORD_ROWS) break;
        const lower = term.toLowerCase();
        if (kept.some((r) => r.term.trim().toLowerCase() === lower)) continue;
        const nextId = kept.reduce((m, r) => Math.max(m, r.id), 0) + 1;
        kept.push({ id: nextId, term, mode: "include" });
      }
      form.replaceRows(kept);
    },
    [form],
  );

  // 失焦即结算：用户打完字直接点「搜索」时 blur 先于 submit 触发，草稿不会丢
  const flushDraft = useCallback(() => {
    if (draft.trim() === "") return;
    commitTerms(draft);
    setDraft("");
  }, [draft, commitTerms]);

  const modeLabels: Record<TermMode, string> = {
    include: t("procurement_kwModeInclude"),
    exclude: t("procurement_kwModeExclude"),
    phrase: t("procurement_kwModePhrase"),
  };

  // chip 模式循环/删除：父侧稳定回调（子组件按自身 row 回传），保证 KeywordChip 的 memo 有效
  const cycleChipMode = useCallback(
    (row: TermRow) => {
      handleRowMode(row.id, MODE_CYCLE[(MODE_CYCLE.indexOf(row.mode) + 1) % MODE_CYCLE.length]);
    },
    [handleRowMode],
  );
  const removeChip = useCallback((row: TermRow) => form.removeRow(row.id), [form]);
  const openKwlibGate = useCallback(() => setGate("kwlib"), [setGate]);

  // ── 预算金额 / 币种（原币种精确筛选，不做汇率换算）──
  const [budgetMin, setBudgetMin] = useState(params.initialBudget?.min ?? "");
  const [budgetMax, setBudgetMax] = useState(params.initialBudget?.max ?? "");
  const [budgetCurrency, setBudgetCurrency] = useState(params.initialBudget?.currency || "USD");

  // URL 是事实源：清除筛选/前进后退时把预算草稿同步回来，避免输入框显示旧值、
  // 下次提交又把已经清掉的条件带回去。
  useEffect(() => {
    setBudgetMin(params.initialBudget?.min ?? "");
    setBudgetMax(params.initialBudget?.max ?? "");
    setBudgetCurrency(params.initialBudget?.currency || "USD");
  }, [params.initialBudget?.min, params.initialBudget?.max, params.initialBudget?.currency]);

  const handleBudgetMinChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setBudgetMin(e.target.value.replace(/[^\d]/g, ""));
  }, []);

  const handleBudgetMaxChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setBudgetMax(e.target.value.replace(/[^\d]/g, ""));
  }, []);

  const handleBudgetCurrencyChange = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    setBudgetCurrency(e.target.value.toUpperCase());
  }, []);

  const handleFormSubmit = useCallback((e: FormEvent) => {
    e.preventDefault();
    // 主框直接手打/粘贴的高级语法（-排除 / "短语"，及含空格被 composeQ 规范成短语的 include 行）：
    // 无 advanced_keyword_search 权益 → 弹升级框并中断提交（与后端静默剥离双保险，防绕过 UI）
    if (!advancedSearchEntitled && hasAdvancedSyntax(composeQ(form.qInput, form.termRows))) {
      setGate("advanced");
      return;
    }
    applySearch(undefined, { budgetMin, budgetMax, budgetCurrency });
    // 移动端提交后收起筛选，回到结果列表（桌面端 `md:` 强制展开，不受影响）
    if (filtersOpen) toggleFilters();
  }, [advancedSearchEntitled, form.qInput, form.termRows, applySearch, filtersOpen, toggleFilters, setGate, budgetMin, budgetMax, budgetCurrency]);

  // 词组选择：整组替换为包含模式行（走 replace_rows 规避批量 dispatch 时序问题）
  // 语义：一行=一个字面单位；含空格的词经 composeQ 规范化为整词短语，与手动 include 行同口径
  //
  // 同时把匹配模式切到「任一命中」：一个词组是用户关注领域的**并列召回集**（建筑 OR 医疗 OR 学校），
  // 而不是交集条件。面板默认 all 会让多词求交集——生产实测真实词组「工程」四词单独各数百至数千条，
  // 但硬 AND 交集为 **0 条**（OR 约 8.4 千条），等于“存了词组一点就空”。
  // 用户若确实要收紧为交集，仍可手动点回「全部匹配」（零结果时会被放宽闸口兜底）。
  // 选词组本身就是一个明确的查询意图，所以直接提交，不再要求用户多点一次「搜索」。
  const pickGroup = useCallback((terms: string[]) => {
    const rows: TermRow[] = terms
      .slice(0, MAX_KEYWORD_ROWS)
      .map((term, i) => ({ id: i + 1, term, mode: "include" }));
    form.replaceRows(rows);
    form.setMatchMode("any");
    // 关键：上面两个 dispatch 是异步的，此刻 applySearch 读到的 inputs 仍是旧快照，
    // 必须把新草稿作为 overrides 显式传入，否则 URL 会丢词组且匹配模式仍是 all。
    applySearch(undefined, { termRows: rows, matchMode: "any" });
  }, [form, applySearch]);
  return {
    draft, setDraft, chips, commitTerms, flushDraft, modeLabels, cycleChipMode, removeChip,
    openKwlibGate,
    budgetMin, budgetMax, budgetCurrency,
    handleBudgetMinChange, handleBudgetMaxChange, handleBudgetCurrencyChange,
    handleFormSubmit, pickGroup,
  };
}

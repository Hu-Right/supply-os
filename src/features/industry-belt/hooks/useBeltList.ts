/**
 * 产业带名录分页 Hook
 *
 * @module features/industry-belt/hooks/useBeltList
 * @description 名录页列表数据获取（服务端分页），支持追加（加载更多）与替换（筛选）模式。
 *              筛选项都是离散动作（下拉点选 / 搜索按钮），无输入防抖需求。
 */
import { useEffect, useState, useCallback, useRef } from "react";
import { fetchIndustryBelts, type IndustryBeltItem } from "../api";

export interface BeltListFilters {
  /** 名录筛选：1 / 2 / 3 / 4（undefined = 全部） */
  program?: number;
  /** 认定级别筛选：national / province（undefined = 全部） */
  level?: "national" | "province";
  province?: string;
  keyword?: string;
  pageSize?: number;
  /** 服务端直出首屏；有值时跳过首次客户端请求 */
  initial?: { belts: IndustryBeltItem[]; total: number };
}

export function useBeltList({ program, level, province, keyword, pageSize = 12, initial }: BeltListFilters) {
  const [belts, setBelts] = useState<IndustryBeltItem[]>(initial?.belts ?? []);
  const [total, setTotal] = useState(initial?.total ?? 0);
  const [loading, setLoading] = useState(!initial);
  const [page, setPageState] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [appendMode, setAppendMode] = useState(false);
  const skipInitialFetchRef = useRef(Boolean(initial));

  useEffect(() => {
    if (skipInitialFetchRef.current) {
      skipInitialFetchRef.current = false;
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchIndustryBelts({ page, pageSize, program, level, province, q: keyword })
      .then((result) => {
        if (cancelled) return;
        if (appendMode && page > 1) setBelts((prev) => [...prev, ...result.items]);
        else setBelts(result.items);
        setTotal(result.total);
      })
      .catch((e) => {
        console.warn("[BeltList] 产业带名录加载失败:", e);
        if (!cancelled && !appendMode) setBelts([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [page, pageSize, program, level, province, keyword, reloadKey, appendMode]);

  /** 替换模式：筛选变化时回第 1 页 */
  const setPage = useCallback((p: number) => {
    setAppendMode(false);
    setPageState(p);
  }, []);

  /** 追加模式：加载更多 */
  const appendPage = useCallback(() => {
    setAppendMode(true);
    setPageState((prev) => prev + 1);
  }, []);

  const reload = useCallback(() => {
    setAppendMode(false);
    setPageState(1);
    setReloadKey((k) => k + 1);
  }, []);

  return { belts, total, loading, page, setPage, appendPage, reload };
}

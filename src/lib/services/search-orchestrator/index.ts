/**
 * 统一搜索主入口 —— 新 notice 链路
 *
 * @module lib/services/search-orchestrator
 * @description 旧 filter-builder / meili-query / mysql-fallback / reference-fast-path /
 *              detail-fetch / format 链路已整体退役；这里只做参数校验并委托
 *              `notice-v2/unified-search`（Meili notices + notice 主表 + SQL 兜底）。
 */
import type { Pool } from "mysql2/promise";
import type { UnifiedSearchResult } from "./types";
import { validateParams, type RawSearchParams } from "./params";
import { searchUnifiedV2 } from "../notice-v2/unified-search";

export type { RawSearchParams } from "./params";

/** 兼容 search-sync 的缓存失效回调；v2 无结果缓存，保留空实现。 */
export function invalidateUnifiedSearchCache(_userId?: number): void {}

export async function searchUnified(
  pool: Pool,
  raw: RawSearchParams,
): Promise<UnifiedSearchResult> {
  const p = validateParams(raw);
  return searchUnifiedV2(pool, p);
}

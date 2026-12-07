/**
 * `match_mode=any` 的检索实现
 *
 * @module lib/services/notice-v2/any-match
 * @description Meilisearch 没有 OR 语法（`medical OR supply` 会被当成字面词），
 *              因此「任一命中」必须拆成多次检索再合并：
 *                - 命中页：federated multi-search，一条词一个 query，由 Meili 合并排序/去重；
 *                - 总数：对「包含词/短语」的每个非空子集做一次计数检索，用容斥原理算并集。
 *              两者分开是因为 federated 的 estimatedTotalHits 是跨 query 的合计，
 *              不是去重后的并集（重叠命中会被重复计入，实测会明显偏大），不能直接当总数。
 *
 *              排除词（`-词`）仍然作用在每个 query 上；短语按原样带引号。
 */
import type { Meilisearch } from "meilisearch";
import { parseAdvancedQuery } from "@/shared/utils/advanced-syntax";

/** Meili 索引的 maxTotalHits 上限（与 index-settings 的 MEILI_MAX_TOTAL_HITS 同口径） */
const MAX_TOTAL_HITS = Number(process.env.MEILI_MAX_TOTAL_HITS || "10000");

export interface AnyQueryTerms {
  /** 包含词/短语（短语保留引号，作为 Meili 的 phrase 查询） */
  terms: string[];
  /** 排除词（不带前导 -） */
  excludes: string[];
}

/** 从 q 里拆出「任一命中」需要分别检索的包含词/短语；排除词单独保留 */
export function extractAnyQueryTerms(q: string): AnyQueryTerms {
  const parsed = parseAdvancedQuery(q);
  const terms = [
    ...parsed.includes,
    ...parsed.phrases.map((p) => `"${p.replace(/"/g, "")}"`),
  ]
    .map((t) => t.trim())
    .filter(Boolean);
  return {
    terms: [...new Set(terms)],
    excludes: [...new Set(parsed.excludes.map((e) => e.trim()).filter(Boolean))],
  };
}

/** 单个词/短语的检索 q：把全局排除词带上，保证并集里也不含排除词 */
export function anyTermQuery(term: string, excludes: readonly string[]): string {
  return [term, ...excludes.map((e) => `-${e}`)].join(" ").trim();
}

/** 容斥原理：counts 按 mask=1..2^n-1 顺序传入，返回并集大小（上限 MAX_TOTAL_HITS） */
export function inclusionExclusionTotal(counts: readonly number[]): number {
  let total = 0;
  for (let i = 0; i < counts.length; i += 1) {
    let bits = 0;
    for (let mask = i + 1; mask; mask &= mask - 1) bits += 1;
    total += bits % 2 === 1 ? counts[i] : -counts[i];
  }
  return Math.max(0, Math.min(total, MAX_TOTAL_HITS));
}

/**
 * 大词集时的并集计数已合并进 `countAnyUnion` 的分批逻辑：
 * 255 次计数放在一个 multiSearch 里要 4.3s，拆成 16 条一批并行后约 1.3s。
 */
export async function countAnyUnion(
  client: Meilisearch,
  indexUid: string,
  terms: readonly string[],
  excludes: readonly string[],
  filter: string,
): Promise<number> {
  const queries: Array<{
    indexUid: string;
    q: string;
    filter: string;
    limit: number;
    attributesToRetrieve: string[];
    matchingStrategy: "all";
  }> = [];
  const n = terms.length;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    const subset = terms.filter((_, i) => (mask & (1 << i)) !== 0);
    queries.push({
      indexUid,
      q: anyTermQuery(subset.join(" "), excludes),
      filter,
      limit: 1,
      attributesToRetrieve: ["id"],
      // 子集计数必须是硬 AND，否则 Meili 默认 last 会让每个子集都退化成放宽匹配，
      // 容斥算出来的并集会偏小/偏大。
      matchingStrategy: "all",
    });
  }
  // Meili 的 multiSearch 是串行执行 queries 的；2^N 次计数必须分批并发，
  // 否则 8 个词（255 次）单请求实测 4.3s，分批 16 条约 1.3s。
  const BATCH = 16;
  const batches: typeof queries[] = [];
  for (let i = 0; i < queries.length; i += BATCH) {
    batches.push(queries.slice(i, i + BATCH));
  }
  const responses = await Promise.all(batches.map((batch) => client.multiSearch({ queries: batch })));
  const counts: number[] = [];
  for (const res of responses) {
    for (const r of res.results) {
      counts.push(Number((r as { estimatedTotalHits?: number }).estimatedTotalHits ?? 0));
    }
  }
  return inclusionExclusionTotal(counts);
}

/** 取「任一命中」的当前页 id：federated multi-search 由 Meili 合并、排序、去重 */
export async function searchAnyHitIds(
  client: Meilisearch,
  indexUid: string,
  terms: readonly string[],
  excludes: readonly string[],
  filter: string,
  sort: string[],
  page: number,
  pageSize: number,
): Promise<number[]> {
  const res = await client.multiSearch({
    federation: { limit: pageSize, offset: (page - 1) * pageSize },
    queries: terms.map((term) => ({
      indexUid,
      q: anyTermQuery(term, excludes),
      filter,
      sort,
      attributesToRetrieve: ["id"],
      matchingStrategy: "all" as const,
    })),
  });
  const ids = (res.hits as Array<{ id?: number | string }>)
    .map((h) => Number(h.id))
    .filter((id) => Number.isFinite(id) && id > 0);
  return [...new Set(ids)];
}

/**
 * `match_mode=any` 的纯逻辑与多查询合并口径。
 *
 * @description Meili 没有 OR：这里钉住「拆词 → 容斥算并集 → federated 取页」三件事，
 *              防止以后又把 any 当成普通 q 拼回去（那会退化成 AND）。
 */
import { describe, it, expect, vi } from "vitest";
import type { Meilisearch } from "meilisearch";
import {
  anyTermQuery,
  countAnyUnion,
  extractAnyQueryTerms,
  inclusionExclusionTotal,
  searchAnyHitIds,
} from "@/lib/services/notice-v2/any-match";

describe("extractAnyQueryTerms", () => {
  it("拆出包含词、短语与排除词", () => {
    const r = extractAnyQueryTerms('medical supply -tender "water supply"');
    expect(r.terms).toEqual(["medical", "supply", '"water supply"']);
    expect(r.excludes).toEqual(["tender"]);
  });

  it("单词/空串不产生任何词", () => {
    expect(extractAnyQueryTerms("")).toEqual({ terms: [], excludes: [] });
  });

  it("anyTermQuery 把排除词带到每个子查询", () => {
    expect(anyTermQuery('"water supply"', ["tender", "battery"])).toBe('"water supply" -tender -battery');
  });
});

describe("inclusionExclusionTotal", () => {
  it("2 词：A+B-A∩B", () => {
    // mask 顺序：A, B, A∩B
    expect(inclusionExclusionTotal([10, 20, 5])).toBe(25);
  });

  it("3 词容斥", () => {
    // mask 顺序：A, B, A∩B, C, A∩C, B∩C, A∩B∩C
    // 并集 = A+B+C - AB - AC - BC + ABC
    expect(inclusionExclusionTotal([10, 20, 5, 30, 6, 7, 2])).toBe(44);
  });

  it("负数/超过上限时夹逼到 [0, MAX_TOTAL_HITS]", () => {
    expect(inclusionExclusionTotal([1, 1, 5])).toBe(0);
    expect(inclusionExclusionTotal([10000, 10000, 10000])).toBe(10000);
  });
});

describe("countAnyUnion", () => {
  it("每个非空子集一次计数，返回并集", async () => {
    const multiSearch = vi.fn().mockResolvedValue({
      results: [
        { estimatedTotalHits: 10 }, // medical
        { estimatedTotalHits: 20 }, // supply
        { estimatedTotalHits: 5 }, // medical supply
      ],
    });
    const client = { multiSearch } as unknown as Meilisearch;

    const total = await countAnyUnion(client, "notices", ["medical", "supply"], [], "lifecycle = 1");

    expect(total).toBe(25);
    expect(multiSearch).toHaveBeenCalledTimes(1);
    const { queries } = multiSearch.mock.calls[0][0] as {
      queries: Array<{ q: string; matchingStrategy?: string }>;
    };
    expect(queries.map((q) => q.q)).toEqual(["medical", "supply", "medical supply"]);
    expect(queries.every((q) => q.matchingStrategy === "all")).toBe(true);
  });

  it("子集超过 16 个时分批并发，结果仍按 mask 顺序参与容斥", async () => {
    const multiSearch = vi.fn(async ({ queries }: { queries: unknown[] }) => ({
      results: queries.map(() => ({ estimatedTotalHits: 1 })),
    }));
    const client = { multiSearch } as unknown as Meilisearch;

    // 5 个词 = 31 个非空子集 → 16 + 15 两批
    const total = await countAnyUnion(
      client,
      "notices",
      ["a", "b", "c", "d", "e"],
      [],
      "lifecycle = 1",
    );

    expect(multiSearch).toHaveBeenCalledTimes(2);
    const sizes = multiSearch.mock.calls.map(
      (call) => (call[0] as { queries: unknown[] }).queries.length,
    );
    expect(sizes).toEqual([16, 15]);
    // 容斥：单 5 - 对 10 + 三 10 - 四 5 + 五 1 = 1
    expect(total).toBe(1);
  });
});

describe("searchAnyHitIds", () => {
  it("federated 取 id、去重，并且每个 query 带排除词", async () => {
    const multiSearch = vi.fn().mockResolvedValue({
      hits: [{ id: 3 }, { id: "3" }, { id: 1 }, { id: 2 }],
    });
    const client = { multiSearch } as unknown as Meilisearch;

    const ids = await searchAnyHitIds(
      client,
      "notices",
      ["medical", "supply"],
      ["tender"],
      "lifecycle = 1",
      ["id:desc"],
      2,
      10,
    );

    expect(ids).toEqual([3, 1, 2]);
    const body = multiSearch.mock.calls[0][0] as {
      federation: { limit: number; offset: number };
      queries: Array<{ q: string; matchingStrategy?: string }>;
    };
    expect(body.federation).toEqual({ limit: 10, offset: 10 });
    expect(body.queries.map((q) => q.q)).toEqual(["medical -tender", "supply -tender"]);
    expect(body.queries.every((q) => q.matchingStrategy === "all")).toBe(true);
  });
});

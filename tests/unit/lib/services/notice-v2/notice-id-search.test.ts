/**
 * 站内公告编号（notice.id）精确检索（回归）
 *
 * 钉住：
 * - 纯数字 / `#数字` 一律只按 notice.id 主键点查（带可见性/筛选条件，不调用 Meili）；
 * - 主键未命中就是空结果，不回退标题关键词或源站编号/采购方参考号；
 * - 关键词搜索不再检索 source_notice_id / buyer_reference（编号只有站内主键一个口径）。
 */
import type { Pool } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";

const meili = vi.hoisted(() => ({
  getClient: vi.fn(),
  initMeilisearch: vi.fn(),
  tryRecover: vi.fn(),
  getIndexName: vi.fn(),
}));
vi.mock("@/lib/services/meilisearch/client", () => meili);

import { parseNoticeIdQuery } from "@/lib/services/notice-v2/notice-id-query";
import { searchUnifiedV2 } from "@/lib/services/notice-v2/unified-search";
import type { UnifiedSearchParams } from "@/lib/services/search-orchestrator/types";

interface Captured {
  sql: string;
  params: unknown[];
}

function makePool(responses: unknown[][]): { pool: Pool; captured: Captured[] } {
  const captured: Captured[] = [];
  let call = 0;
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      captured.push({ sql, params });
      const rows = responses[call] ?? [];
      call += 1;
      return [rows, []];
    },
  } as unknown as Pool;
  return { pool, captured };
}

function makeParams(overrides: Partial<UnifiedSearchParams> = {}): UnifiedSearchParams {
  return {
    mode: "default",
    page: 1,
    pageSize: 10,
    locale: "zh",
    q: "",
    country: "",
    deadlineFrom: "",
    deadlineTo: "",
    deadlineWithinDays: 0,
    noticeType: "",
    featuredOnly: false,
    sort: "latest",
    ...overrides,
  };
}

function cardRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 12345,
    sourceNoticeId: "EXT-1",
    buyerReference: "BUY-1",
    titleOrig: "Original title",
    titleZh: "中文标题",
    procurementType: 1,
    countryCode: "FR",
    buyerNameRaw: "Buyer",
    buyerNameZh: "采购方",
    amountValue: "100.00",
    amountCurrency: "EUR",
    deadlineAt: 1900000000,
    deadlinePrecision: 2,
    deadlineState: 1,
    deadlineType: 1,
    deadlineTimezone: null,
    timezoneSource: 0,
    publishedAt: 1800000000,
    isOpportunity: 1,
    platformName: "Platform",
    attachments: [],
    contacts: null,
    ...overrides,
  };
}

const ID_EQ = /n\.id\s*=\s*\?/;

beforeEach(() => {
  vi.clearAllMocks();
  meili.getClient.mockReturnValue(null);
  meili.initMeilisearch.mockReturnValue(null);
  meili.tryRecover.mockResolvedValue(true);
  meili.getIndexName.mockReturnValue("notices_test");
});

describe("parseNoticeIdQuery", () => {
  it("纯数字与 #数字 都解析为同一个站内主键", () => {
    expect(parseNoticeIdQuery("12345")).toBe(12345);
    expect(parseNoticeIdQuery("  #12345  ")).toBe(12345);
    expect(parseNoticeIdQuery(42)).toBe(42);
    expect(parseNoticeIdQuery("9007199254740991")).toBe(9007199254740991);
  });

  it("非整串编号形态一律不当主键（避免标题数字/源站编号被误判）", () => {
    expect(parseNoticeIdQuery("")).toBeNull();
    expect(parseNoticeIdQuery("0")).toBeNull();
    expect(parseNoticeIdQuery("#0")).toBeNull();
    expect(parseNoticeIdQuery("00123")).toBeNull();
    expect(parseNoticeIdQuery("-123")).toBeNull();
    expect(parseNoticeIdQuery("123abc")).toBeNull();
    expect(parseNoticeIdQuery("12 345")).toBeNull();
    expect(parseNoticeIdQuery('"12345"')).toBeNull();
    expect(parseNoticeIdQuery("#")).toBeNull();
    expect(parseNoticeIdQuery("9007199254740992")).toBeNull();
  });
});

describe("searchUnifiedV2 站内编号精确检索", () => {
  it("q=#id 命中时直接返回该公告，SQL 带可见性/筛选条件且不调用 Meili", async () => {
    const { pool, captured } = makePool([[cardRow()]]);
    const result = await searchUnifiedV2(
      pool,
      makeParams({ q: "#12345", country: "FR", noticeType: "ITB" }),
    );

    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ id: 12345, sourceNoticeId: "EXT-1" });
    expect(captured).toHaveLength(1);

    const { sql, params } = captured[0];
    expect(sql).toMatch(ID_EQ);
    expect(sql).toMatch(/n\.visibility = 1/);
    expect(sql).toMatch(/n\.lifecycle = 1/);
    expect(sql).toMatch(/n\.country_code = \?/);
    expect(sql).toMatch(/n\.procurement_type = \?/);
    expect(params).toContain(12345);
    expect(params).toContain("FR");
    expect(meili.getClient).not.toHaveBeenCalled();
  });

  it("不带 # 的纯数字同样只按主键精确查（不再走关键词/源站编号）", async () => {
    const { pool, captured } = makePool([[cardRow()]]);
    const result = await searchUnifiedV2(pool, makeParams({ q: "12345" }));

    expect(result.total).toBe(1);
    expect((result.items[0] as { id: number }).id).toBe(12345);
    expect(captured).toHaveLength(1);
    expect(captured[0].sql).toMatch(ID_EQ);
    expect(captured[0].params).toContain(12345);
    expect(meili.getClient).not.toHaveBeenCalled();
  });

  it("纯数字主键未命中就是空结果，不回退旧编号或关键词检索", async () => {
    const { pool, captured } = makePool([[]]);
    const result = await searchUnifiedV2(pool, makeParams({ q: "2024" }));

    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
    expect(captured).toHaveLength(1);
    expect(captured[0].sql).toMatch(ID_EQ);
    expect(meili.getClient).not.toHaveBeenCalled();
  });

  it("q=#id 未命中（不存在/被可见性筛选排除）返回空，不回退关键词检索", async () => {
    const { pool, captured } = makePool([[]]);
    const result = await searchUnifiedV2(pool, makeParams({ q: "#12345" }));
    expect(result.total).toBe(0);
    expect(captured).toHaveLength(1);
    expect(meili.getClient).not.toHaveBeenCalled();
  });

  it("精确命中时第 2 页不再重复返回同一条（total 仍为 1）", async () => {
    const { pool } = makePool([[cardRow()]]);
    const result = await searchUnifiedV2(pool, makeParams({ q: "#12345", page: 2 }));
    expect(result.items).toEqual([]);
    expect(result.total).toBe(1);
  });

  it("关键词 SQL 兜底只匹配三语标题与买家名，不匹配正文、source_notice_id / buyer_reference", async () => {
    // Meili 不可用 → 走 MySQL 兜底：COUNT 0 条 + 列表空
    const { pool, captured } = makePool([[{ total: 0 }], []]);
    const result = await searchUnifiedV2(pool, makeParams({ q: "tender" }));

    expect(result.fallback).toBe("mysql_degraded");
    expect(captured).toHaveLength(2);
    const countSql = captured[0].sql;
    expect(countSql).toMatch(/n\.title_orig LIKE \?/);
    expect(countSql).toMatch(/n\.title_zh LIKE \?/);
    expect(countSql).toMatch(/n\.title_en LIKE \?/);
    expect(countSql).toMatch(/n\.buyer_name_raw LIKE \?/);
    expect(countSql).toMatch(/n\.buyer_name_zh LIKE \?/);
    expect(countSql).not.toMatch(/content_orig\s+LIKE/i);
    expect(countSql).not.toMatch(/content_zh\s+LIKE/i);
    expect(countSql).not.toMatch(/source_notice_id\s+LIKE/i);
    expect(countSql).not.toMatch(/buyer_reference\s+LIKE/i);
    // title_orig / title_zh / title_en / buyer_name_raw / buyer_name_zh 各一个 LIKE 参数
    expect(captured[0].params.filter((v) => v === "%tender%")).toHaveLength(5);
  });
});

/**
 * 迁移 109（认证字典下线中国侧证书）单元测试
 *
 * @module tests/unit/lib/db/migration-109-retire-cn-certifications
 * @description 这一刀会**物理删除**字典行并改写供应商档案，最容易写错的是：
 *              1. 识别范围写成硬编码/误伤——这里按 scope 动态取 code，测试钉住「只删 CN 行」；
 *              2. tags/meta 清理大小写不敏感、且只动命中的行（不能把无关行洗一遍）；
 *              3. 删除的是字典行，不是 supplier 行。
 */
import { describe, it, expect } from "vitest";
import { migration } from "@/lib/db/migrations/109-diag-retire-cn-certifications";

interface Captured {
  sql: string;
  params?: unknown[];
}

const CN_ROWS = [
  { id: 501, code: "CCC" },
  { id: 502, code: "CQC" },
  { id: 503, code: "NMPA" },
  { id: 504, code: "ORGANIC-CN" },
  { id: 505, code: "GJB9001" },
];

function makePool(certRows: Array<{ id: number; code: string }>, supplierRows: Array<Record<string, unknown>>) {
  const calls: Captured[] = [];
  const pool = {
    query: async (sql: string, params?: unknown[]): Promise<[unknown[], unknown[]]> => {
      calls.push({ sql, params });
      if (sql.includes("FROM supplier_certifications")) return [certRows, []];
      if (sql.includes("FROM supplier")) return [supplierRows, []];
      return [[], []];
    },
  };
  return { pool, calls };
}

describe("迁移 109：下线中国侧证书", () => {
  it("按 scope 识别中国侧证书，清理 tags/meta 后物理删除字典行", async () => {
    const { pool, calls } = makePool(CN_ROWS, [
      // 命中：大小写混合 + meta 键也要清
      {
        id: 1,
        certification_tags: ["ISO9001", "CCC", "CE"],
        certification_meta: { CCC: { noExpiry: false, validUntil: "2027-01-01" }, ISO9001: { noExpiry: true } },
      },
      // 命中：小写 code + 只剩 meta 键
      { id: 2, certification_tags: ["ccc"], certification_meta: { CQC: { noExpiry: true } } },
      // 不命中：不该产生 UPDATE
      { id: 3, certification_tags: ["ISO9001"], certification_meta: { ISO9001: { noExpiry: true } } },
      // 命中：JSON 字符串形态（驱动差异）+ meta 为 NULL
      { id: 4, certification_tags: '["GJB9001"]', certification_meta: null },
    ]);

    await migration.up(pool as never);

    const updates = calls.filter((c) => c.sql.startsWith("UPDATE supplier SET"));
    expect(updates).toHaveLength(3);
    expect(updates.map((u) => (u.params ?? [])[2])).toEqual([1, 2, 4]);

    const first = updates[0].params as [string, string, number];
    expect(JSON.parse(first[0])).toEqual(["ISO9001", "CE"]);
    expect(JSON.parse(first[1])).toEqual({ ISO9001: { noExpiry: true } });

    const second = updates[1].params as [string, string, number];
    expect(JSON.parse(second[0])).toEqual([]);
    expect(JSON.parse(second[1])).toEqual({});

    const fourth = updates[2].params as [string, string, number];
    expect(JSON.parse(fourth[0])).toEqual([]);
    expect(JSON.parse(fourth[1])).toEqual({});

    const del = calls.find((c) => c.sql.startsWith("DELETE FROM supplier_certifications"));
    expect(del).toBeTruthy();
    expect(del?.params).toEqual([CN_ROWS.map((r) => r.id)]);
  });

  it("没有 CN 行时直接返回，不扫供应商、不删任何东西", async () => {
    const { pool, calls } = makePool([], []);
    await migration.up(pool as never);
    expect(calls).toHaveLength(1);
    expect(calls.every((c) => !c.sql.startsWith("DELETE") && !c.sql.startsWith("UPDATE"))).toBe(true);
  });

  it("版本号/名称固定，便于迁移账本核对", () => {
    expect(migration.version).toBe(109);
    expect(migration.name).toBe("diag_retire_cn_certifications");
  });
});

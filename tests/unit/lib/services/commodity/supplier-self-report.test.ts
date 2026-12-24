/**
 * 供应商品目自报服务单测（fake pool，无库）
 *
 * 现行口径（与后台人工校对同一套码）：
 * - 形制过滤：L1 大类与脏码在归一层剔除；
 * - 存在性丢弃：树里查无此码（status≠1）进 dropped，绝不落库；
 * - 整套替换：写前清空该供应商全部品目码，不按 source 并存；
 * - 完整行：写 code_id / level1..5_id / is_primary，供后台按层级筛选；
 * - supplierId 非法零查库零写。
 */
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";

interface Call {
  sql: string;
  params: unknown[];
}

function makePool(existing: Record<string, { name_zh: string; level: number }>) {
  const calls: Call[] = [];
  const chainCodes = new Set<string>();
  for (const code of Object.keys(existing)) {
    const digits = code.replace("UGT-", "");
    for (let len = 2; len <= digits.length; len += 2) chainCodes.add(`UGT-${digits.slice(0, len)}`);
  }
  const sortedChains = [...chainCodes].sort((a, b) => a.length - b.length || a.localeCompare(b));
  const idByCode = new Map(sortedChains.map((code, i) => [code, 100 + i]));
  const treeRows = sortedChains.map((code) => {
    const digits = code.replace("UGT-", "");
    return {
      id: idByCode.get(code),
      code,
      name_zh: existing[code]?.name_zh ?? `上级 ${code}`,
      level: digits.length / 2,
    };
  });

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params: params as unknown[] });
    if (/FROM commodity_backbone/.test(sql)) {
      const codes = params as string[];
      return [treeRows.filter((r) => codes.includes(r.code))];
    }
    if (/SELECT code, name FROM supplier_backbone_interests/.test(sql)) {
      return [[]];
    }
    return [{ affectedRows: 0 }];
  });
  return { pool: { query } as unknown as Pool, calls, idByCode };
}

describe("replaceSupplierSelfReport", () => {
  it("L1 与脏码在归一层剔除；合法码会连同祖先一起点查", async () => {
    const { pool, calls } = makePool({ "UGT-0101": { name_zh: "电力、热力", level: 2 } });
    const { replaceSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    const r = await replaceSupplierSelfReport(pool, 7, [
      "UGT-01", // L1 大类 → 拒
      "UGT-XY", // 脏形制 → 拒
      "", // 空 → 拒
      "UGT-0101",
      "  UGT-0101  ",
      12345,
    ]);

    expect(r.stored).toEqual(["UGT-0101"]);
    expect(r.dropped).toEqual([]);

    const treeCall = calls.find((c) => /FROM commodity_backbone/.test(c.sql))!;
    expect((treeCall.params as string[]).sort()).toEqual(["UGT-01", "UGT-0101"]);
  });

  it("形制合法但树里查无 → dropped；落库时写完整祖先链与主标签，不再按来源隔离", async () => {
    const { pool, calls, idByCode } = makePool({ "UGT-0101": { name_zh: "电力、热力", level: 2 } });
    const { replaceSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    const r = await replaceSupplierSelfReport(pool, 7, ["UGT-0101", "UGT-999999"]);

    expect(r.stored).toEqual(["UGT-0101"]);
    expect(r.dropped).toEqual(["UGT-999999"]);

    const del = calls.find((c) => /DELETE FROM supplier_backbone_interests/.test(c.sql))!;
    expect(del.sql).not.toContain("source");
    expect(del.params).toEqual([7]);

    const insert = calls.find((c) => /INSERT INTO supplier_backbone_interests/.test(c.sql))!;
    expect(insert.sql).toContain("level1_id");
    expect(insert.sql).toContain("is_primary");
    expect(insert.params[0]).toBe("supplier");
    expect(insert.params[1]).toBe(7);
    expect(Number(insert.params[2])).toBeGreaterThan(0); // code_id
    expect(insert.params[3]).toBe("UGT-0101");
    expect(insert.params[4]).toBe("电力、热力");
    expect(insert.params[5]).toBe(2);
    expect(insert.params[6]).toBe(String(idByCode.get("UGT-01"))); // level1_id
    expect(insert.params[7]).toBe(String(idByCode.get("UGT-0101"))); // level2_id
    expect(insert.params.slice(8, 11)).toEqual(["", "", ""]);
    expect(insert.params[11]).toBe("self_report");
    expect(insert.params[12]).toBe(1); // 第一条为主标签
    expect(insert.params[13]).toBe(3); // weight
    expect(insert.params[14]).toBe(1); // confidence
    expect(insert.params).not.toContain("UGT-999999");
  });

  it("空集或全部 dropped：只发一条清空全部品目码的 DELETE，无 INSERT", async () => {
    const { pool, calls } = makePool({});
    const { replaceSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    const r = await replaceSupplierSelfReport(pool, 7, ["UGT-0101"]);
    expect(r).toEqual({ stored: [], dropped: ["UGT-0101"] });

    const dels = calls.filter((c) => /DELETE FROM supplier_backbone_interests/.test(c.sql));
    expect(dels).toHaveLength(1);
    expect(dels[0].sql).not.toContain("NOT IN");
    expect(dels[0].params).toEqual([7]);
    expect(calls.some((c) => /INSERT INTO/.test(c.sql))).toBe(false);
  });

  it("空入参：同样清空当前全部品目码", async () => {
    const { pool, calls } = makePool({});
    const { replaceSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    const r = await replaceSupplierSelfReport(pool, 7, []);
    expect(r).toEqual({ stored: [], dropped: [] });
    const dels = calls.filter((c) => /DELETE FROM supplier_backbone_interests/.test(c.sql));
    expect(dels).toHaveLength(1);
    expect(dels[0].params).toEqual([7]);
  });

  it("多码：整批替换、只有第一条 is_primary=1，所有行都有祖先层级", async () => {
    const { pool, calls } = makePool({
      "UGT-0101": { name_zh: "电力、热力", level: 2 },
      "UGT-010101": { name_zh: "电力生产", level: 3 },
    });
    const { replaceSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    const r = await replaceSupplierSelfReport(pool, 7, ["UGT-0101", "UGT-010101"]);
    expect(r.stored.sort()).toEqual(["UGT-0101", "UGT-010101"]);

    const insert = calls.find((c) => /INSERT INTO supplier_backbone_interests/.test(c.sql))!;
    expect(insert.params).toHaveLength(30);
    expect(insert.params.filter((p) => p === "self_report")).toHaveLength(2);
    // 每行第 13 个参数是 is_primary：第一条 1、第二条 0
    expect([insert.params[12], insert.params[27]]).toEqual([1, 0]);
  });

  it("supplierId 非法：零查库零写，返回空结果", async () => {
    const { pool, calls } = makePool({ "UGT-0101": { name_zh: "x", level: 2 } });
    const { replaceSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    const r = await replaceSupplierSelfReport(pool, 0, ["UGT-0101"]);
    expect(r).toEqual({ stored: [], dropped: [] });
    expect(calls).toHaveLength(0);
  });
});

describe("listSupplierSelfReport", () => {
  it("读取全部来源的当前品目码并映射双语名（树名优先，树外旧码回退兴趣表快照）", async () => {
    const calls: Call[] = [];
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return [[
        { code: "UGT-0101", name: "电力、热力", tree_name_zh: "电力、热力", tree_name_en: "Electricity and Heat" },
        { code: "UGT-0102", name: "煤炭开采", tree_name_zh: null, tree_name_en: null },
      ]];
    });
    const pool = { query } as unknown as Pool;
    const { listSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    const nodes = await listSupplierSelfReport(pool, 7);
    expect(nodes).toEqual([
      { code: "UGT-0101", nameZh: "电力、热力", nameEn: "Electricity and Heat" },
      { code: "UGT-0102", nameZh: "煤炭开采", nameEn: "" },
    ]);
    expect(calls[0].sql).not.toContain("source = ?");
    expect(calls[0].sql).toContain("LEFT JOIN commodity_backbone");
    expect(calls[0].sql).toContain("is_primary DESC");
    expect(calls[0].params).toEqual([7]);
  });

  it("supplierId 非法：空数组、不查库", async () => {
    const query = vi.fn();
    const pool = { query } as unknown as Pool;
    const { listSupplierSelfReport } = await import(
      "@/lib/services/commodity/supplier-self-report"
    );

    expect(await listSupplierSelfReport(pool, -1)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});

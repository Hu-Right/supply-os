/**
 * 相似公告：判定依据只认品目码（回归）
 *
 * 钉住 2026-12-05 的决策：去掉「同国家」兜底。
 * 这条断言不是风格问题——带国家兜底时，91% 的无码公告会退化成
 * 「同国家最新 6 条」，把修路工程推给医疗设备标书。
 */
import type { Pool } from "mysql2/promise";
import { describe, expect, it } from "vitest";
import { getSimilarNoticesV2 } from "@/lib/services/notice-v2/similar";

interface Captured {
  sql: string;
  params: unknown[];
}

/** 构造一个只记录 SQL 的假 pool，按调用次序返回预设行 */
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

describe("getSimilarNoticesV2", () => {
  it("源公告没有品目码时直接返回空数组，且不再查公告表", async () => {
    const { pool, captured } = makePool([[]]);
    const items = await getSimilarNoticesV2(pool, 123, 6);

    expect(items).toEqual([]);
    // 只应发生 1 次查询（取品目码）。若出现第 2 次，说明又在按别的维度兜底。
    expect(captured).toHaveLength(1);
  });

  it("有品目码时按 IN 查候选，且 WHERE 里没有国家等兜底条件", async () => {
    const { pool, captured } = makePool([[{ code: "UGT-0101" }, { code: "UGT-02" }], []]);
    await getSimilarNoticesV2(pool, 123, 6);

    expect(captured).toHaveLength(2);
    // 源公告与候选都只读 notice_ugt_label（旧 notice_item_code 已删除）
    expect(captured[0].sql).toContain("FROM notice_ugt_label c");
    expect(captured[1].sql).toContain("FROM notice_ugt_label c2");
    expect(captured[1].sql).not.toContain("notice_item_code");
    // 最深共同层级直接取标签自带 level，不再按码串长度现算
    expect(captured[1].sql).toContain("MAX(c2.level) AS maxdepth");
    expect(captured[1].sql).not.toContain("CHAR_LENGTH");

    const { sql, params } = captured[1];

    // 两个码 → 两个占位符，后面依次是「排除自身 id」和 limit
    expect(params).toEqual(["UGT-0101", "UGT-02", 123, 6]);

    // 只按品目码匹配：不允许出现 any 形式的国家等值条件
    expect(sql).not.toMatch(/n\.country_code\s*=\s*\?/);

    // 排序：最深共同层级优先 → 共同码数量 → 时间
    expect(sql).toMatch(/ORDER BY m\.maxdepth DESC, m\.shared DESC/);
  });

  it("limit 被夹在 1..12", async () => {
    const a = makePool([[{ code: "A" }], []]);
    await getSimilarNoticesV2(a.pool, 1, 999);
    expect(a.captured[1].params.at(-1)).toBe(12);

    const b = makePool([[{ code: "A" }], []]);
    await getSimilarNoticesV2(b.pool, 1, 0);
    expect(b.captured[1].params.at(-1)).toBe(6);
  });
});

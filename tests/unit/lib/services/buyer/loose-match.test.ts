/**
 * 宽松匹配（P1，2026-12-05）：去注释/标点/尾部法律形式后的唯一命中。
 *
 * 红线：宽松键只在「同国唯一」或「全局唯一」时生效；出现多个候选一律放弃，
 * 不能因为“看起来像”把公告挂到错误机构上。
 */
import { describe, it, expect, vi } from "vitest";
import type { Pool } from "mysql2/promise";

vi.mock("server-only", () => ({}));

import {
  loadBuyerEntityIndex,
  resolveBuyerEntity,
  resolveBuyerEntityDetailed,
} from "@/lib/services/buyer/entity-index";
import { buyerLooseKeys } from "@/lib/services/buyer/name-variants";

type Row = {
  alias: string | null;
  country_code: string | null;
  buyer_id: number;
  canonical_name: string | null;
  name_zh: string | null;
  buyer_group: string | null;
};

function makePool(rows: Row[]) {
  const buyerRows = [...new Map(rows.map((r) => [r.buyer_id, { ...r }])).values()];
  const query = vi.fn(async (sql: string) => {
    const s = String(sql);
    if (/FROM buyer\s+WHERE status/.test(s)) return [buyerRows];
    return [rows];
  });
  return { pool: { query } as unknown as Pool };
}

function row(partial: Partial<Row> & { alias: string; buyer_id: number }): Row {
  return {
    country_code: "GH",
    canonical_name: partial.alias,
    name_zh: "规范名",
    buyer_group: null,
    ...partial,
  } as Row;
}

describe("buyerLooseKeys", () => {
  it("去括号注释 / 标点 / 尾部法律形式词", () => {
    expect(buyerLooseKeys("Ministry of Health (MoH)")).toContain("MINISTRY OF HEALTH");
    expect(buyerLooseKeys("Ministry of Health, Ghana")).toContain("MINISTRY OF HEALTH GHANA");
    expect(buyerLooseKeys("Acme Trading Co., Ltd.")).toContain("ACME TRADING");
    expect(buyerLooseKeys("The National Health Service")).toContain("NATIONAL HEALTH SERVICE");
  });

  it("不产出与精确键相同的键，也不产出过短键", () => {
    expect(buyerLooseKeys("NATO")).toEqual([]);
    expect(buyerLooseKeys("A B C D E F G H I J K L M N O P")).not.toContain("A B C D E F G H I J K L M N O P");
  });
});

describe("resolveBuyerEntity 宽松回退", () => {
  it("同国唯一：带括号/法律形式的写法能命中已有实体", async () => {
    const { pool } = makePool([
      row({ alias: "Ministry of Health (MoH)", buyer_id: 7, country_code: "GH", canonical_name: "Ministry of Health (MoH)" }),
    ]);
    const index = await loadBuyerEntityIndex(pool);
    expect(resolveBuyerEntity(index, "Ministry of Health Ltd", "GH")?.buyerId).toBe(7);
    expect(resolveBuyerEntityDetailed(index, "Ministry of Health Ltd", "GH")?.matchedBy).toBe("loose");
  });

  it("精确命中优先于宽松命中", async () => {
    const { pool } = makePool([
      row({ alias: "Ministry of Health", buyer_id: 1, country_code: "GH", canonical_name: "Ministry of Health" }),
      row({ alias: "Ministry of Health (MoH)", buyer_id: 2, country_code: "GH", canonical_name: "Ministry of Health (MoH)" }),
    ]);
    const index = await loadBuyerEntityIndex(pool);
    const hit = resolveBuyerEntityDetailed(index, "Ministry of Health", "GH");
    expect(hit?.entity.buyerId).toBe(1);
    expect(hit?.matchedBy).toBe("exact");
  });

  it("宽松键冲突（多实体）→ 放弃，不猜", async () => {
    const { pool } = makePool([
      row({ alias: "Ministry of Health (MoH)", buyer_id: 1, country_code: "KE", canonical_name: "Ministry of Health (MoH)" }),
      row({ alias: "Ministry of Health (MOH)", buyer_id: 2, country_code: "TZ", canonical_name: "Ministry of Health (MOH)" }),
    ]);
    const index = await loadBuyerEntityIndex(pool);
    // 无国家维 → 全局出现两个实体，宽松键不可判定
    expect(resolveBuyerEntity(index, "Ministry of Health", null)).toBeNull();
    // 指定国家维 → 唯一，可以命中
    expect(resolveBuyerEntity(index, "Ministry of Health", "KE")?.buyerId).toBe(1);
  });
});

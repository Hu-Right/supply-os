import { describe, it, expect } from "vitest";
import { upsertProjection } from "@/lib/services/procurement/projection";

describe("upsertProjection — 平台采购公告投影口径", () => {
  it("审核通过后的平台公告写 entry_source=2 且 rfq_status=2（与后台有效公告门控一致）", async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes("SELECT id FROM notice")) return [[], []];
        if (sql.trim().startsWith("INSERT INTO notice")) return [{ insertId: 101 }, []];
        if (sql.includes("DELETE FROM notice_doc")) return [{ affectedRows: 0 }, []];
        return [[], []];
      },
    };
    const src = {
      projectId: 1,
      noticePk: null,
      reference: "OSPT-2026-1",
      buyerOrgName: "Test Buyer",
      buyerUserId: null,
      description: "desc",
      row: {
        title_zh: "Test notice",
        budget_public: 0,
        budget_amount: null,
        budget_currency: "CNY",
        quote_deadline_at: null,
        delivery_country: "CN",
        method: "rfq",
      },
    };

    const noticeId = await upsertProjection(db as never, src as never, 1_798_000_000);
    expect(noticeId).toBe(101);

    const insert = calls.find((c) => /INSERT INTO notice\b/.test(c.sql));
    expect(insert).toBeTruthy();
    const match = insert!.sql.match(/INSERT INTO notice \(([^)]+)\)/);
    expect(match).toBeTruthy();
    const cols = match![1].split(",").map((s) => s.trim().replace(/`/g, ""));
    const valueOf = (name: string) => {
      const i = cols.indexOf(name);
      expect(i, `列清单缺 ${name}`).toBeGreaterThanOrEqual(0);
      return insert!.params?.[i];
    };
    expect(valueOf("entry_source")).toBe(2);
    expect(valueOf("rfq_status")).toBe(2);
  });
});

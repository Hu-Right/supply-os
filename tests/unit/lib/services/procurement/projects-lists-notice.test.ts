import { describe, expect, it } from "vitest";
import { listMine, listPlaza } from "@/lib/services/procurement/projects-lists";

describe("采购项目列表优先返回 notice 字段", () => {
  it("listMine 用 notice 标题/正文/截止/商务条件覆盖项目行", async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("COUNT(*)")) return [[{ total: 1 }], []];
        return [[{
          id: 7, title_zh: "旧标题", title_en: "Old", background: "旧背景",
          quote_deadline_at: 1, incoterm: "EXW", payment_terms: "旧条件",
          notice_title_zh: "新标题", notice_title_en: "New", notice_content_zh: "新正文",
          notice_content_orig: null, notice_deadline_at: 222, notice_incoterm: "CIF",
          notice_payment_terms: "新条件",
        }], []];
      },
    };
    const result = await listMine(db as never, 5);
    expect(result.items[0]).toMatchObject({
      title_zh: "新标题", title_en: "New", background: "新正文",
      quote_deadline_at: 222, incoterm: "CIF", payment_terms: "新条件",
    });
  });

  it("listPlaza 的关键词查询读取 notice 标题和正文", async () => {
    const sqls: string[] = [];
    const db = {
      query: async (sql: string) => {
        sqls.push(sql);
        if (sql.includes("COUNT(*)")) return [[{ total: 0 }], []];
        return [[], []];
      },
    };
    await listPlaza(db as never, { keyword: "课桌椅" });
    const countSql = sqls.find((sql) => sql.includes("COUNT(*)"));
    expect(countSql).toContain("LEFT JOIN notice n ON n.id = p.notice_pk");
    expect(countSql).toContain("n.title_zh");
    expect(countSql).toContain("n.content_zh");
  });
});

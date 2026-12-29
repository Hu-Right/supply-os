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
          notice_title_orig: "新原标题", notice_title_zh: "新中文标题", notice_title_en: "New",
          notice_content_orig: "新原文", notice_content_zh: "新中文正文",
          notice_deadline_at: 222, notice_incoterm: "CIF",
          notice_payment_terms: "新条件",
        }], []];
      },
    };
    const result = await listMine(db as never, 5);
    expect(result.items[0]).toMatchObject({
      title_zh: "新中文标题", title_en: "New", background: "新中文正文",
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

  it("中文内容缺失时列表回退到原文标题和正文", async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("COUNT(*)")) return [[{ total: 1 }], []];
        return [[{
          id: 7, title_zh: "旧标题", title_en: "Old", background: "旧背景",
          notice_title_zh: null, notice_title_orig: "原文标题", notice_title_en: null,
          notice_content_zh: null, notice_content_orig: "原文正文",
        }], []];
      },
    };
    const result = await listMine(db as never, 5);
    expect(result.items[0]).toMatchObject({ title_zh: "原文标题", background: "原文正文" });
  });
});

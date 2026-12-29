/**
 * 迁移 140：平台采购需求的标题/背景改读原文列，并清理旧的中文副本。
 */
import { describe, expect, it } from "vitest";
import { migration } from "@/lib/db/migrations/140-procurement-original-title-content";

describe("迁移 140：平台采购需求标题/背景以原文列为准", () => {
  it("有效视图仍按中文列优先，中文内容缺失时回退原文列", async () => {
    const sqls: string[] = [];
    const pool = {
      query: async (sql: string) => {
        sqls.push(sql);
        return [[], []];
      },
    };
    await migration.up(pool as never);

    const viewSql = sqls.find((sql) => sql.includes("CREATE OR REPLACE VIEW procurement_projects_effective"));
    expect(viewSql).toContain("COALESCE(NULLIF(n.title_zh, ''), n.title_orig) AS title_zh");
    expect(viewSql).toContain("COALESCE(NULLIF(n.content_zh, ''), n.content_orig) AS background");
  });

  it("仅清空平台 RFQ 的中文副本，保留历史英文列", async () => {
    const sqls: string[] = [];
    const pool = {
      query: async (sql: string) => {
        sqls.push(sql);
        return [[], []];
      },
    };
    await migration.up(pool as never);

    const updateSql = sqls.find((sql) => sql.startsWith("UPDATE notice SET"));
    expect(updateSql).toContain("title_zh = NULL, content_zh = NULL");
    expect(updateSql).toContain("entry_source = 2");
    expect(updateSql).toContain("rfq_status IS NOT NULL");
    expect(updateSql).not.toContain("title_en");
  });
});

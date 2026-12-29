import { describe, expect, it } from "vitest";
import { migration } from "@/lib/db/migrations/141-drop-unused-procurement-columns";

describe("迁移 141：删除已下线的采购项目列", () => {
  it("先重建有效视图去掉旧列，再删除项目表列", async () => {
    const sqls: string[] = [];
    const pool = {
      query: async (sql: string) => {
        sqls.push(sql);
        return [[], []];
      },
    };
    await migration.up(pool as never);

    const viewSql = sqls.find((sql) => sql.includes("CREATE OR REPLACE VIEW procurement_projects_effective"));
    const alterSql = sqls.find((sql) => sql.includes("ALTER TABLE procurement_projects"));
    expect(viewSql).toBeTruthy();
    expect(viewSql).not.toContain("w.contracting_mode");
    expect(viewSql).not.toContain("w.allow_partial_bid");
    expect(alterSql).toContain("DROP COLUMN contracting_mode");
    expect(alterSql).toContain("DROP COLUMN allow_partial_bid");
    expect(sqls.indexOf(alterSql!)).toBeGreaterThan(sqls.indexOf(viewSql!));
  });
});

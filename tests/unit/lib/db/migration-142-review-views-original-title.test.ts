import { describe, expect, it } from "vitest";
import { migration } from "@/lib/db/migrations/142-review-views-original-title";

describe("迁移 142：审核视图标题回退原文", () => {
  it("审核队列与查重视图都使用 title_zh 优先、title_orig 回退", async () => {
    const sqls: string[] = [];
    const pool = {
      query: async (sql: string) => {
        sqls.push(sql);
        return [[], []];
      },
    };
    await migration.up(pool as never);
    const all = sqls.join("\n");
    expect(all.match(/COALESCE\(NULLIF\(n\.title_zh, ''\), n\.title_orig\)/g)).toHaveLength(2);
    expect(sqls[0]).toContain("v_procurement_active_duplicate_keys");
    expect(sqls[1]).toContain("v_procurement_review_queue");
  });
});

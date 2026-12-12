/**
 * 迁移 108（诊断目标市场剥离中国侧）单元测试
 *
 * @module tests/unit/lib/db/migration-108-retire-cn-market
 * @description 数据迁移最怕「UPDATE 条件写宽/写窄」：把不该停的市场停了，
 *              或漏清中国侧证书的 requirement_kind。这里用假 pool 把 SQL 录下来钉住：
 *              1. market_scope 只停用 CN，且是软停用（is_active=0，不 DELETE）；
 *              2. 中国侧证书按 scope 码精确匹配（FIND_IN_SET，不是 LIKE '%CN%'）；
 *              3. 只清 requirement_kind，不动 is_active/category（证书仍可申报）。
 */
import { describe, it, expect } from "vitest";
import { migration } from "@/lib/db/migrations/108-diag-retire-cn-market";

interface Captured {
  sql: string;
  params?: unknown[];
}

function makePool(): { pool: { query: (sql: string, params?: unknown[]) => Promise<[unknown[], unknown[]]> }; calls: Captured[] } {
  const calls: Captured[] = [];
  const pool = {
    query: async (sql: string, params?: unknown[]): Promise<[unknown[], unknown[]]> => {
      calls.push({ sql, params });
      return [[], []];
    },
  };
  return { pool, calls };
}

describe("迁移 108：诊断目标市场剥离中国侧", () => {
  it("market_scope 只软停用 CN（不物理删除）", async () => {
    const { pool, calls } = makePool();
    await migration.up(pool as never);

    const marketSql = calls[0]?.sql ?? "";
    expect(marketSql).toContain("UPDATE market_scope");
    expect(marketSql).toContain("is_active = 0");
    expect(marketSql).toContain("code = 'CN'");
    expect(marketSql).not.toContain("DELETE");
  });

  it("中国侧证书按 scope 码精确命中，只清 requirement_kind", async () => {
    const { pool, calls } = makePool();
    await migration.up(pool as never);

    const certSql = calls[1]?.sql ?? "";
    // scope 可能是逗号多值：精确按码匹配，避免 LIKE '%CN%' 误伤（如 "CNX"）
    expect(certSql).toContain("FIND_IN_SET('CN'");
    expect(certSql).not.toContain("LIKE");
    expect(certSql).toContain("SET requirement_kind = NULL");
    expect(certSql).toContain("requirement_kind IS NOT NULL");
    // 证书本身留在字典里：不删行、不停用、不改分类
    expect(certSql).not.toContain("DELETE");
    expect(certSql).not.toContain("is_active");
    expect(certSql).not.toContain("category");
  });

  it("版本号/名称固定，便于迁移账本核对", () => {
    expect(migration.version).toBe(108);
    expect(migration.name).toBe("diag_retire_cn_market");
  });
});

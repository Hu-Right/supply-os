/**
 * 迁移 110（公告品目码旧码制收口）单元测试
 *
 * @module tests/unit/lib/db/migration-110-notice-item-code-legacy-quarantine
 * @description 这条迁移干两件事，任何一件写歪都会造成静默数据损失，所以用假 pool
 *              把 SQL 与参数逐条录下来钉住：
 *              1. **换算**只接受「深层 8 位码」——`XX000000` 段级码在 UNSPSC 与 CPV
 *                 里含义可能完全相反（45 印刷 vs 施工、50 食品 vs 维修），必须排除；
 *              2. **隔离**必须先写 `taxonomy_intake` 再删，且留底为 `resolved`、隔离为
 *                 `pending`，两种来源名互不占用唯一键（`source_table` 后缀区分）；
 *              3. 两个方向都以 `b.code IS NULL` 为判据 ⇒ 幂等：换算过的码已在树上，
 *                 第二轮不再命中，不会把合法 UGT 码删掉。
 */
import { describe, it, expect } from "vitest";
import { migration } from "@/lib/db/migrations/110-notice-item-code-legacy-quarantine";

interface Captured {
  sql: string;
  params?: unknown[];
}

function makePool(): {
  pool: { query: (sql: string, params?: unknown[]) => Promise<[unknown[], unknown[]]> };
  calls: Captured[];
} {
  const calls: Captured[] = [];
  const pool = {
    query: async (sql: string, params?: unknown[]): Promise<[unknown[], unknown[]]> => {
      calls.push({ sql, params });
      return [[], []];
    },
  };
  return { pool, calls };
}

const isL1 = (v: unknown): boolean => /^UGT-\d{2}$/.test(String(v));
/** 段级码（`XX000000`）：在 UNSPSC 与 CPV 间歧义，本迁移一律不换算 */
const isSegmentLevel = (v: unknown): boolean => /^\d{2}000000$/.test(String(v));

describe("迁移 110：公告品目码旧码制收口", () => {
  it("每条换算都以「域外码」为判据（幂等，不会重跑时删掉合法码）", async () => {
    const { pool, calls } = makePool();
    await migration.up(pool as never);

    const convertSqls = calls.filter((c) => c.sql.includes("WHERE b.code IS NULL"));
    expect(convertSqls.length).toBe(calls.length);
    // 换算后的码已在树上，第二轮 `b.code IS NULL` 不再命中
    for (const c of convertSqls) expect(c.sql).toContain("commodity_backbone");
  });

  it("换算目标一律是 UGT L1 码，且绝不换算段级歧义码", async () => {
    const { pool, calls } = makePool();
    await migration.up(pool as never);

    const updates = calls.filter((c) => c.sql.includes("UPDATE IGNORE notice_item_code"));
    expect(updates.length).toBeGreaterThan(0);

    let converted = 0;
    for (const c of updates) {
      const [target, ...codes] = (c.params ?? []) as string[];
      expect(isL1(target)).toBe(true);
      expect(c.sql).toContain("SET n.code = ?, n.level = 1");
      for (const code of codes) {
        expect(code).toMatch(/^\d{8}$/);
        expect(isSegmentLevel(code)).toBe(false);
        converted++;
      }
    }
    expect(converted).toBeGreaterThan(0);
  });

  it("换算行先留底为 resolved，再改码", async () => {
    const { pool, calls } = makePool();
    await migration.up(pool as never);

    const audits = calls.filter((c) => c.sql.includes("'resolved'"));
    expect(audits.length).toBeGreaterThan(0);
    for (const a of audits) {
      expect(a.sql).toContain("INSERT IGNORE INTO taxonomy_intake");
      expect(a.sql).toContain("JSON_OBJECT('targetL1'");
      // 留底来源名带后缀，与隔离行互不占用 (source_table, source_pk) 唯一键
      expect(a.params?.[0]).toBe("notice_item_code:convert");
    }
  });

  it("其余域外码先进吸收队列（pending），再从挂载表删除", async () => {
    const { pool, calls } = makePool();
    await migration.up(pool as never);

    const quarantineIdx = calls.findIndex(
      (c) => c.sql.includes("'pending'") && c.sql.includes("旧码制未直接落库"),
    );
    const deleteIdx = calls.findIndex((c) => c.sql.includes("DELETE n FROM notice_item_code"));
    expect(quarantineIdx).toBeGreaterThan(-1);
    expect(deleteIdx).toBeGreaterThan(quarantineIdx);
    expect(calls[deleteIdx].sql).toContain("WHERE b.code IS NULL");
  });

  it("版本号/名称固定，便于迁移账本核对", () => {
    expect(migration.version).toBe(110);
    expect(migration.name).toBe("notice_item_code_legacy_quarantine");
  });
});

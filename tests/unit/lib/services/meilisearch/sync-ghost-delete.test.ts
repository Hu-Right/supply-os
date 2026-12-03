/**
 * Meili 索引残留清理条件（新主表口径）
 *
 * 不变量：`syncNoticeIds` 以 `notice` 为唯一事实源——
 *   · 准入（lifecycle=1 且 visibility=1 且非稳定过期）→ 写文档；
 *   · 已存在的 id 但不再准入 → 删文档；
 *   · 任何一侧都查不到（从未进过 notice）→ 不写不删；
 *   · 入参是旧 pk 时按源站公告号解析到新 id 后再走同一套判定。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Pool } from "mysql2/promise";

vi.mock("server-only", () => ({}));

const deleteDocuments = vi.fn(async () => ({ taskUid: 1 }));
// SDK 的 addDocumentsInBatches 返回 Promise 数组（EnqueuedTaskPromise[]），不是单个 Promise
const addDocumentsInBatches = vi.fn(() => [Promise.resolve({ taskUid: 1 })]);
const index = vi.fn(() => ({ addDocumentsInBatches, deleteDocuments }));

vi.mock("@/lib/services/meilisearch/client", () => ({
  getClient: () => ({ index }),
  isHealthy: () => true,
  getIndexName: () => "notices_test",
}));

import { syncNoticeIds } from "@/lib/services/meilisearch/sync";

function docRow(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    source_notice_id: "S1",
    title_orig: "t",
    lifecycle: 1,
    visibility: 1,
    deadline_at: 0,
    country_codes: "[]",
    item_codes: "[]",
    ...over,
  };
}

/** 按 SQL 形态分派：直查新 id / 旧 pk 回查 / 取文档行 */
function makePool(opts: { noticeIds?: number[]; legacyIds?: number[]; docs?: unknown[] }) {
  const query = vi.fn(async (sql: string) => {
    const s = String(sql);
    if (s.includes("JOIN notice n ON n.source_notice_id")) {
      return [(opts.legacyIds ?? []).map((id) => ({ id }))];
    }
    if (s.includes("SELECT id FROM notice WHERE id IN")) {
      return [(opts.noticeIds ?? []).map((id) => ({ id }))];
    }
    return [opts.docs ?? []];
  });
  return { pool: { query } as unknown as Pool, query };
}

describe("syncNoticeIds 索引残留清理", () => {
  beforeEach(() => vi.clearAllMocks());

  it("准入行 → 写文档、不删", async () => {
    const { pool } = makePool({ noticeIds: [5], docs: [docRow({ id: 5 })] });
    const r = await syncNoticeIds(pool, [5]);
    expect(r.synced).toBe(1);
    expect(r.deleted).toBe(0);
    expect(addDocumentsInBatches).toHaveBeenCalled();
    expect(deleteDocuments).not.toHaveBeenCalled();
  });

  it("已下架（lifecycle=0）→ 删索引文档", async () => {
    const { pool } = makePool({ noticeIds: [6], docs: [docRow({ id: 6, lifecycle: 0 })] });
    const r = await syncNoticeIds(pool, [6]);
    expect(r.deleted).toBe(1);
    expect(deleteDocuments).toHaveBeenCalledWith([6]);
  });

  it("不可见（visibility=0）→ 删索引文档", async () => {
    const { pool } = makePool({ noticeIds: [7], docs: [docRow({ id: 7, visibility: 0 })] });
    expect((await syncNoticeIds(pool, [7])).deleted).toBe(1);
    expect(deleteDocuments).toHaveBeenCalledWith([7]);
  });

  it("稳定过期 → 删索引文档", async () => {
    const stale = Math.floor(Date.now() / 1000) - 31 * 24 * 3600;
    const { pool } = makePool({ noticeIds: [8], docs: [docRow({ id: 8, deadline_at: stale })] });
    expect((await syncNoticeIds(pool, [8])).deleted).toBe(1);
  });

  it("过期未满清退余量 → 不删（仍在管线）", async () => {
    const recent = Math.floor(Date.now() / 1000) - 24 * 3600;
    const { pool } = makePool({ noticeIds: [9], docs: [docRow({ id: 9, deadline_at: recent })] });
    expect((await syncNoticeIds(pool, [9])).deleted).toBe(0);
    expect(deleteDocuments).not.toHaveBeenCalled();
  });

  it("从未进过 notice（两侧都查不到）→ 不写不删", async () => {
    const { pool } = makePool({});
    const r = await syncNoticeIds(pool, [10]);
    expect(r.synced).toBe(0);
    expect(r.deleted).toBe(0);
    expect(deleteDocuments).not.toHaveBeenCalled();
  });

  it("旧 pk 入参 → 按源站公告号解析到新 id 后写文档", async () => {
    const { pool, query } = makePool({ noticeIds: [], legacyIds: [42], docs: [docRow({ id: 42 })] });
    const r = await syncNoticeIds(pool, [1_793_606_085]);
    expect(r.synced).toBe(1);
    expect(r.deleted).toBe(0);
    const sqls = query.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(sqls.some((s: string) => s.includes("JOIN notice n ON n.source_notice_id"))).toBe(true);
  });
});

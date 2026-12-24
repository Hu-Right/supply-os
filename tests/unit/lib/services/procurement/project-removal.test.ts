/**
 * 采购需求删除 / 从列表移除（mock 连接池，不连库）
 * @module tests/unit/lib/services/procurement/project-removal
 */
import { describe, it, expect, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { removeProject } from "@/lib/services/procurement/project-removal";
import { listMine } from "@/lib/services/procurement/projects-lists";

const NOW = 1_777_593_600;

interface Call {
  sql: string;
  params?: unknown[];
}

function fakeDb(row: Record<string, unknown> | null) {
  const calls: Call[] = [];
  const conn = {
    beginTransaction: vi.fn().mockResolvedValue(undefined),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes("SELECT p.id, p.status, b.user_id")) return [row ? [row] : []];
      return [{ affectedRows: 1 }];
    }),
  };
  const pool = { getConnection: vi.fn().mockResolvedValue(conn) } as unknown as Pool;
  return { pool, conn, calls };
}

const row = (over: Record<string, unknown> = {}) => ({
  id: 7,
  status: "draft",
  user_id: 42,
  ...over,
});

describe("removeProject — 用户侧删除一律软隐藏", () => {
  it("draft：只写 removed_ts，不删子表/附件/主行", async () => {
    const { pool, conn, calls } = fakeDb(row());

    const r = await removeProject(pool, { projectId: 7, userId: 42, at: NOW });

    expect(r).toEqual({ ok: true, outcome: "hidden" });
    expect(conn.commit).toHaveBeenCalledOnce();
    expect(conn.rollback).not.toHaveBeenCalled();

    const update = calls.find((c) => c.sql.includes("SET removed_ts = ?"));
    expect(update?.params).toEqual([NOW, NOW, 7]);
    expect(calls.some((c) => c.sql.startsWith("DELETE"))).toBe(false);
  });

  it("draft：更新 removed_ts 失败 → 整体回滚并抛出", async () => {
    const { pool, conn, calls } = fakeDb(row());
    const original = conn.query.getMockImplementation()!;
    conn.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes("SET removed_ts = ?")) throw new Error("db down");
      return original(sql, params);
    });

    await expect(removeProject(pool, { projectId: 7, userId: 42, at: NOW })).rejects.toThrow("db down");
    expect(conn.rollback).toHaveBeenCalledOnce();
    expect(conn.commit).not.toHaveBeenCalled();
  });

  it("closed：写 removed_ts，不删任何业务行", async () => {
    const { pool, conn, calls } = fakeDb(row({ status: "closed" }));

    const r = await removeProject(pool, { projectId: 7, userId: 42, at: NOW });

    expect(r).toEqual({ ok: true, outcome: "hidden" });
    expect(conn.commit).toHaveBeenCalledOnce();

    const update = calls.find((c) => c.sql.includes("SET removed_ts = ?"));
    expect(update?.params).toEqual([NOW, NOW, 7]);
    expect(calls.some((c) => c.sql.startsWith("DELETE"))).toBe(false);
  });
});

describe("removeProject — 拒绝面", () => {
  it("已发布（及非草稿非关闭态）不可删除，只能撤回", async () => {
    const { pool, conn, calls } = fakeDb(row({ status: "published" }));

    const r = await removeProject(pool, { projectId: 7, userId: 42, at: NOW });

    expect(r).toEqual({ ok: false, reason: "state_invalid" });
    expect(conn.rollback).toHaveBeenCalledOnce();
    expect(conn.commit).not.toHaveBeenCalled();
    expect(calls.some((c) => c.sql.startsWith("DELETE") || c.sql.includes("SET removed_ts"))).toBe(false);
  });

  it("非 owner 返回 forbidden，不落任何写", async () => {
    const { pool, conn } = fakeDb(row({ user_id: 99 }));

    const r = await removeProject(pool, { projectId: 7, userId: 42, at: NOW });

    expect(r).toEqual({ ok: false, reason: "forbidden" });
    expect(conn.rollback).toHaveBeenCalledOnce();
    expect(conn.commit).not.toHaveBeenCalled();
  });

  it("项目不存在返回 not_found", async () => {
    const { pool, conn } = fakeDb(null);

    const r = await removeProject(pool, { projectId: 7, userId: 42, at: NOW });

    expect(r).toEqual({ ok: false, reason: "not_found" });
    expect(conn.commit).not.toHaveBeenCalled();
  });
});

describe("listMine — 已移除项目不再出现在工作台", () => {
  it("SQL 过滤 removed_ts，并按状态/分页透传", async () => {
    const queries: Call[] = [];
    const db = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes("COUNT(*)")) return [[{ total: 0 }]];
        return [[]];
      }),
    } as unknown as Pool;

    const r = await listMine(db, 42, { status: "closed", page: 1, pageSize: 20 });

    expect(r.total).toBe(0);
    for (const q of queries) {
      expect(q.sql).toContain("removed_ts IS NULL");
      expect(q.params).toContain(42);
      expect(q.params).toContain("closed");
    }
  });
});

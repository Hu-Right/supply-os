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

describe("removeProject — 草稿物理删除", () => {
  it("draft：清子表（含字节）后删主表，事务提交", async () => {
    const { pool, conn, calls } = fakeDb(row());

    const r = await removeProject(pool, { projectId: 7, userId: 42, at: NOW });

    expect(r).toEqual({ ok: true, outcome: "deleted" });
    expect(conn.commit).toHaveBeenCalledOnce();
    expect(conn.rollback).not.toHaveBeenCalled();

    // 字节文件先按项目清（附件 + 招标文件两通道）
    const uploadDeletes = calls.filter((c) => c.sql.includes("DELETE u FROM upload_files u"));
    expect(uploadDeletes).toHaveLength(2);

    // 响应子表按 response_id 子查询清（草稿期理论上为空，防御性清理）
    expect(calls.some((c) => c.sql.includes("DELETE f FROM procurement_response_files f"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("DELETE i FROM procurement_response_items i"))).toBe(true);

    // 各从表 + 主表都按 project_id 删
    for (const table of [
      "procurement_evaluations",
      "procurement_envelope_openings",
      "procurement_awards",
      "procurement_tenders",
      "procurement_tender_configs",
      "procurement_tender_documents",
      "procurement_authorizations",
      "procurement_reviews",
      "procurement_revisions",
      "procurement_events",
      "method_decisions",
      "procurement_attachments",
      "procurement_items",
      "procurement_lots",
      "procurement_responses",
    ]) {
      expect(calls.some((c) => c.sql === `DELETE FROM ${table} WHERE project_id = ?`), table).toBe(true);
    }
    const projectDelete = calls.find((c) => c.sql === "DELETE FROM procurement_projects WHERE id = ?");
    expect(projectDelete?.params).toEqual([7]);
  });

  it("draft：任一语句失败 → 整体回滚并抛出", async () => {
    const { pool, conn, calls } = fakeDb(row());
    const original = conn.query.getMockImplementation()!;
    conn.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes("DELETE FROM procurement_revisions")) throw new Error("db down");
      return original(sql, params);
    });

    await expect(removeProject(pool, { projectId: 7, userId: 42, at: NOW })).rejects.toThrow("db down");
    expect(conn.rollback).toHaveBeenCalledOnce();
    expect(conn.commit).not.toHaveBeenCalled();
    expect(calls.some((c) => c.sql === "DELETE FROM procurement_projects WHERE id = ?")).toBe(false);
  });
});

describe("removeProject — 已关闭只从列表移除", () => {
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

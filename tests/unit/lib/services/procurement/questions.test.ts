import { describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { answerProjectQuestion, askProjectQuestion } from "@/lib/services/procurement/questions";

const NOW = 1_777_593_600;

function fakeConn(handler: (sql: string, params?: unknown[]) => unknown) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const conn = {
    beginTransaction: vi.fn().mockResolvedValue(undefined),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      return handler(sql, params);
    }),
  };
  const pool = {
    query: vi.fn(async () => [[{ supplier_id: 3 }]]),
    getConnection: vi.fn().mockResolvedValue(conn),
  } as unknown as Pool;
  return { pool, conn, calls };
}

const ASK_PROJECT = {
  id: 7,
  version_no: 2,
  status: "published",
  method: "rfq",
  quote_deadline_at: NOW + 86_400,
  tender_status: "published",
};

describe("askProjectQuestion", () => {
  it("未认证供应商不能提问", async () => {
    const pool = {
      query: vi.fn(async () => [[]]),
      getConnection: vi.fn(),
    } as unknown as Pool;
    const r = await askProjectQuestion(pool, { projectId: 7, userId: 9, question: "能否提供图纸？", at: NOW });
    expect(r).toEqual({ ok: false, reason: "not_supplier" });
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  it("报价截止后不再接受提问", async () => {
    const { pool, calls } = fakeConn((sql) => (
      sql.includes("FROM procurement_projects_effective p WHERE p.id")
        ? [[{ ...ASK_PROJECT, quote_deadline_at: NOW }]]
        : [[]]
    ));
    const r = await askProjectQuestion(pool, { projectId: 7, userId: 9, question: "还能补交资质吗？", at: NOW });
    expect(r).toEqual({ ok: false, reason: "state_invalid" });
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_questions"))).toBe(false);
  });

  it("答疑截止后即使未到报价截止也不再接受提问", async () => {
    const { pool, calls } = fakeConn((sql) => (
      sql.includes("FROM procurement_projects_effective p WHERE p.id")
        ? [[{ ...ASK_PROJECT, qa_deadline_at: NOW }]]
        : [[]]
    ));
    const r = await askProjectQuestion(pool, { projectId: 7, userId: 9, question: "还能提问吗？", at: NOW });
    expect(r).toEqual({ ok: false, reason: "state_invalid" });
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_questions"))).toBe(false);
  });

  it("报价中提交问题：保存待答复问题并写 question_submitted 审计事件", async () => {
    const { pool, conn, calls } = fakeConn((sql) => {
      if (sql.includes("FROM procurement_projects_effective p WHERE p.id")) return [[ASK_PROJECT]];
      if (sql.includes("INSERT INTO procurement_questions")) return [{ insertId: 55 }];
      return [{ affectedRows: 1 }];
    });
    const r = await askProjectQuestion(pool, {
      projectId: 7,
      userId: 9,
      question: "  是否可以提供英文技术说明书？  ",
      at: NOW,
    });
    expect(r).toEqual({ ok: true, id: 55, status: "pending", createdAt: NOW });
    const insert = calls.find(([sql]) => sql.includes("INSERT INTO procurement_questions"));
    expect(insert?.[1]).toEqual([7, 2, 3, 9, "是否可以提供英文技术说明书？", NOW, NOW]);
    const event = calls.find(([sql]) => sql.includes("INSERT INTO procurement_events"));
    expect(event?.[0]).toContain("question_submitted");
    expect(event?.[1]?.[2]).toBe(9);
    expect(conn.commit).toHaveBeenCalledOnce();
  });
});

const ANSWERED_QUESTION = {
  id: 55,
  project_id: 7,
  version_no: 2,
  supplier_id: 3,
  question_status: "pending",
  project_status: "published",
  method: "rfq",
  quote_deadline_at: NOW + 86_400,
  tender_status: "published",
  buyer_user_id: 42,
};

describe("answerProjectQuestion", () => {
  it("必须声明不改变采购条件", async () => {
    const pool = { getConnection: vi.fn() } as unknown as Pool;
    const r = await answerProjectQuestion(pool, {
      questionId: 55,
      buyerUserId: 42,
      answer: "可以提供英文版。",
      nonSubstantiveAttestation: false,
      at: NOW,
    });
    expect(r).toEqual({ ok: false, reason: "attestation_required" });
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  it("非本项目采购方不能答复", async () => {
    const { pool } = fakeConn((sql) => (
      sql.includes("FROM procurement_questions q") ? [[ANSWERED_QUESTION]] : [[]]
    ));
    const r = await answerProjectQuestion(pool, {
      questionId: 55,
      buyerUserId: 99,
      answer: "可以提供英文版。",
      nonSubstantiveAttestation: true,
      at: NOW,
    });
    expect(r).toEqual({ ok: false, reason: "forbidden" });
  });

  it("采购方答复：更新问题为已回答并写 question_answered 审计事件", async () => {
    const { pool, conn, calls } = fakeConn((sql) => (
      sql.includes("FROM procurement_questions q") ? [[ANSWERED_QUESTION]] : [{ affectedRows: 1 }]
    ));
    const r = await answerProjectQuestion(pool, {
      questionId: 55,
      buyerUserId: 42,
      answer: "可以提供英文技术说明书。",
      nonSubstantiveAttestation: true,
      at: NOW,
    });
    expect(r).toEqual({ ok: true, id: 55, status: "answered", answeredAt: NOW });
    const update = calls.find(([sql]) => sql.includes("UPDATE procurement_questions"));
    expect(update?.[1]).toEqual(["可以提供英文技术说明书。", 42, NOW, NOW, 55]);
    const event = calls.find(([sql]) => sql.includes("INSERT INTO procurement_events"));
    expect(event?.[0]).toContain("question_answered");
    expect(event?.[1]?.[2]).toBe(42);
    expect(conn.commit).toHaveBeenCalledOnce();
  });
});

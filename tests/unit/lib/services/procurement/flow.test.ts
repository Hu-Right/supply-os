/**
 * 授权签署 / 发布闸单测（mock 连接池）
 * @module tests/unit/lib/services/procurement/flow
 */
import { describe, it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import type { Pool } from "mysql2/promise";
// file-upload 拉起 server-only（pool 链），单测内 mock 掉上传落库
vi.mock("@/lib/services/file-upload", () => ({
  saveProcurementScan: vi.fn(async (p: { filename: string }) => ({
    url: `/api/procurement/authorization-files/${p.filename}`,
    filename: p.filename,
  })),
}));
import { signAuthorization } from "@/lib/services/procurement/authorization";
import { applyReviewDecision, confirmPublishRfqProject } from "@/lib/services/procurement/tender";
import { computeLetterHash } from "@/lib/services/procurement/authorization-letter";
import { PROJECT_EDITABLE_COLUMNS } from "@/lib/services/procurement/projects-types";

const NOW = 1_777_593_600;
const PID = 7;

const LETTER_HASH = computeLetterHash({
  reference: "OSPR-2026-000007",
  versionNo: 2,
  buyerOrgName: "西安某新能源有限公司",
  projectTitle: "采购光伏组件 10MW",
});

interface Handlers {
  [sqlFragment: string]: (sql: string) => unknown;
}

function fakeDb(handlers: Handlers) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const conn = {
    beginTransaction: vi.fn().mockResolvedValue(undefined),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      for (const key of Object.keys(handlers)) if (sql.includes(key)) return handlers[key](sql);
      return [[]];
    }),
    execute: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      for (const key of Object.keys(handlers)) if (sql.includes(key)) return handlers[key](sql);
      return [{ affectedRows: 1, insertId: 55 }];
    }),
  };
  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      for (const key of Object.keys(handlers)) if (sql.includes(key)) return handlers[key](sql);
      return [[]];
    }),
    execute: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      for (const key of Object.keys(handlers)) if (sql.includes(key)) return handlers[key](sql);
      return [{ affectedRows: 1 }];
    }),
    getConnection: vi.fn().mockResolvedValue(conn),
  } as unknown as Pool;
  return { pool, conn, calls };
}

const PROJECT = {
  id: PID,
  reference: "OSPR-2026-000007",
  buyer_id: 1,
  version_no: 2,
  status: "submitted",
  title_zh: "采购光伏组件 10MW",
  title_en: null,
  background: "背景",
  budget_amount: "1200.00",
  budget_currency: "CNY",
  budget_public: 1,
  delivery_country: "肯尼亚",
  delivery_city: "内罗毕",
  delivery_province: null,
  delivery_address: null,
  quote_deadline_at: NOW + 86400,
  primary_ugt_code: "UGT-0301",
  notice_pk: null,
  contact_disclosure: "org_only",
  // F02 授权确认：发布闸第三道（2026-11 补）；旧测试夹具没有它会命中 publish_blocked
  authorize_publish: 1,
  method: "rfq",
};

const HASH_ITEM = { name_zh: "组件", spec: "540W", quantity: "1000", qty_unit: "块" };
const frozenEditable = Object.fromEntries(
  PROJECT_EDITABLE_COLUMNS.map((col) => [col, (PROJECT as Record<string, unknown>)[col] ?? null]),
);
const FROZEN_HASH = createHash("sha256")
  .update(JSON.stringify({ project: frozenEditable, lots: [], items: [HASH_ITEM], attachments: [] }), "utf8")
  .digest("hex");
const CHECKS = Object.fromEntries(
  ["buyer_subject", "agent_authorization", "requirement_completeness", "category_scope", "budget_funding",
    "supplier_qualification", "evaluation_rule", "compliance", "attachments"].map((key) => [key, true]),
);

describe("signAuthorization — 签署闸", () => {
  const scan = { buffer: Buffer.from("scan"), contentType: "image/png" };

  it("版本不匹配 → version_conflict（改稿后旧签署拒绝）", async () => {
    const { pool } = fakeDb({
      "SELECT * FROM procurement_projects_effective": () => [[PROJECT]],
      "SELECT org_name FROM procurement_buyers": () => [[{ org_name: "西安某新能源有限公司" }]],
    });
    const r = await signAuthorization(pool, {
      projectId: PID, signerUid: 42, signerName: "张三", letterHash: LETTER_HASH, versionNo: 1, scan,
    });
    expect(r).toEqual({ ok: false, reason: "version_conflict" });
  });

  it("letterHash 与当前版本授权书不符 → letter_mismatch", async () => {
    const { pool } = fakeDb({
      "SELECT * FROM procurement_projects_effective": () => [[PROJECT]],
      "SELECT org_name FROM procurement_buyers": () => [[{ org_name: "西安某新能源有限公司" }]],
    });
    const r = await signAuthorization(pool, {
      projectId: PID, signerUid: 42, signerName: "张三", letterHash: "0".repeat(64), versionNo: 2, scan,
    });
    expect(r).toEqual({ ok: false, reason: "letter_mismatch" });
  });

  it("合法签署 → pending 落库", async () => {
    const { pool, calls } = fakeDb({
      "SELECT * FROM procurement_projects_effective": () => [[PROJECT]],
      "SELECT org_name FROM procurement_buyers": () => [[{ org_name: "西安某新能源有限公司" }]],
    });
    const r = await signAuthorization(pool, {
      projectId: PID, signerUid: 42, signerName: "张三", letterHash: LETTER_HASH, versionNo: 2, scan, at: NOW,
    });
    expect(r.ok).toBe(true);
    const insert = calls.find(([sql]) => sql.includes("INSERT INTO procurement_authorizations"));
    expect(insert).toBeDefined();
    expect(insert![1]).toContain(LETTER_HASH);
  });
});

describe("applyReviewDecision — 发布闸", () => {
  function baseHandlers(over: { auth?: string; buyer?: string; projectStatus?: string } = {}): Handlers {
    const project = { ...PROJECT, status: over.projectStatus ?? "submitted" };
    return {
      "SELECT * FROM procurement_projects_effective": () => [[project]],
      "SELECT id, status, version_no, buyer_id FROM procurement_projects_effective": () => [
        [{ id: PID, status: project.status, version_no: 2, buyer_id: 1 }],
      ],
      "SELECT status FROM procurement_authorizations": () => [[{ status: over.auth ?? "verified" }]],
      "SELECT status FROM procurement_buyers WHERE id": () => [[{ status: over.buyer ?? "verified" }]],
      "SELECT org_name, user_id FROM procurement_buyers": () => [[{ org_name: "西安某新能源有限公司", user_id: 42 }]],
      "FROM procurement_items WHERE project_id": () => [[HASH_ITEM]],
      "SELECT content_hash FROM procurement_revisions": () => [[{ content_hash: FROZEN_HASH }]],
      "SELECT reviewer FROM procurement_reviews WHERE project_id": () => [[{ reviewer: "other-reviewer" }]],
      "INSERT INTO bid_notices": () => [{ insertId: 9001 }],
      "INSERT INTO platform_notice_guard": () => [{ affectedRows: 1 }],
      "INSERT INTO procurement_tenders": () => [{ insertId: 3 }],
      "UPDATE procurement_tenders SET tender_no": () => [{ affectedRows: 1 }],
      "SELECT id FROM procurement_reviews WHERE project_id": () => [[]],
    };
  }

  it("授权未核验 → authorization_required（工单不消耗）", async () => {
    const { pool, conn } = fakeDb(baseHandlers({ auth: "pending" }));
    const r = await applyReviewDecision(pool, {
      projectId: PID, version: 2, decision: "approved", stage: "final", checklist: CHECKS, callbackId: "cb-1", at: NOW,
    });
    expect(r).toEqual({ ok: false, reason: "authorization_required" });
    expect(conn.rollback).toHaveBeenCalled();
  });

  it("采购主体未认证 → buyer_not_verified（F01 发布前置）", async () => {
    const { pool } = fakeDb(baseHandlers({ buyer: "pending" }));
    const r = await applyReviewDecision(pool, {
      projectId: PID, version: 2, decision: "approved", stage: "final", checklist: CHECKS, callbackId: "cb-2", at: NOW,
    });
    expect(r).toEqual({ ok: false, reason: "buyer_not_verified" });
  });

  it("RFQ 复核通过 → approved（待确认发布），不直接投影或建 tender", async () => {
    const { pool, calls, conn } = fakeDb(baseHandlers());
    const r = await applyReviewDecision(pool, {
      projectId: PID, version: 2, decision: "approved", stage: "final", checklist: CHECKS, callbackId: "cb-3", reviewerRef: "RV-1", at: NOW,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.status).toBe("approved");
    expect(r.tenderNo).toBeUndefined();
    expect(calls.find(([sql]) => sql.includes("INSERT INTO notice"))).toBeUndefined();
    expect(calls.find(([sql]) => sql.includes("INSERT INTO procurement_tenders"))).toBeUndefined();
    expect(conn.commit).toHaveBeenCalledOnce();
  });

  it("退回理由不足 10 字 → reason_required", async () => {
    const { pool } = fakeDb(baseHandlers());
    const r = await applyReviewDecision(pool, {
      projectId: PID, version: 2, decision: "rejected", stage: "final", checklist: CHECKS, reason: "不行", callbackId: "cb-4", at: NOW,
    });
    expect(r).toEqual({ ok: false, reason: "reason_required" });
  });

  it("退回合规 → need_info（可补充后重提）", async () => {
    const { pool } = fakeDb(baseHandlers());
    const r = await applyReviewDecision(pool, {
      projectId: PID, version: 2, decision: "rejected", stage: "final", checklist: CHECKS,
      reason: "缺少技术规格与验收标准，请补充完整后再提交", callbackId: "cb-5", at: NOW,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.status).toBe("need_info");
  });
});

describe("confirmPublishRfqProject — 待发布确认", () => {
  it("approved 项目经采购方确认后 published、建 tender 并写投影", async () => {
    const project = { ...PROJECT, status: "approved" };
    const { pool, calls } = fakeDb({
      "SELECT * FROM procurement_projects_effective": () => [[project]],
      "SELECT id, status, version_no, buyer_id FROM procurement_projects_effective": () => [
        [{ id: PID, status: "approved", version_no: 2, buyer_id: 1 }],
      ],
      "SELECT org_name, user_id, status FROM procurement_buyers": () => [
        [{ org_name: "西安某新能源有限公司", user_id: 42, status: "verified" }],
      ],
      "SELECT status FROM procurement_authorizations": () => [[{ status: "verified" }]],
      "FROM procurement_items WHERE project_id": () => [[HASH_ITEM]],
      "SELECT confirmed_by FROM procurement_revisions": () => [[{ confirmed_by: 42 }]],
      "INSERT INTO bid_notices": () => [{ insertId: 9001 }],
      "INSERT INTO procurement_tenders": () => [{ insertId: 3 }],
    });
    const r = await confirmPublishRfqProject(pool, { projectId: PID, buyerUserId: 42, at: NOW });
    expect(r).toMatchObject({ ok: true, status: "published", tenderNo: "OSPT-2026-000003" });
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_tenders"))).toBe(true);
    expect(calls.some(([sql]) => sql.includes("INSERT INTO notice"))).toBe(true);
    expect(calls.some(([sql]) => sql.includes("publish_confirmed"))).toBe(true);
  });

  it("只有 approved 的采购项目可以由采购方确认发布", async () => {
    const { pool } = fakeDb({
      "SELECT * FROM procurement_projects_effective": () => [[{ ...PROJECT, status: "under_review" }]],
      "SELECT org_name, user_id, status FROM procurement_buyers": () => [
        [{ org_name: "西安某新能源有限公司", user_id: 42, status: "verified" }],
      ],
    });
    const r = await confirmPublishRfqProject(pool, { projectId: PID, buyerUserId: 42, at: NOW });
    expect(r).toEqual({ ok: false, reason: "state_invalid" });
  });
});

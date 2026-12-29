import { describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import {
  addContractMilestoneFile,
  createContractMilestone,
  deleteContractMilestoneFile,
  generateProjectContracts,
  listProjectContracts,
  transitionContract,
  transitionContractMilestone,
} from "@/lib/services/procurement/contracts";

vi.mock("@/lib/services/file-upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/file-upload")>();
  return {
    ...actual,
    saveProcurementFile: vi.fn(async ({ filename }: { filename: string }) => ({
      filename,
      url: `${actual.PROCUREMENT_FILE_URL_PREFIX}/${filename}`,
    })),
    deleteProcurementFile: vi.fn(async () => undefined),
  };
});

const NOW = 1_777_593_600;

function fakeDb(options: {
  conn?: (sql: string, params?: unknown[]) => unknown;
  pool?: (sql: string, params?: unknown[]) => unknown;
}) {
  const connCalls: Array<[string, unknown[] | undefined]> = [];
  const poolCalls: Array<[string, unknown[] | undefined]> = [];
  const conn = {
    beginTransaction: vi.fn().mockResolvedValue(undefined),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      connCalls.push([sql, params]);
      return options.conn?.(sql, params) ?? [[]];
    }),
  };
  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      poolCalls.push([sql, params]);
      return options.pool?.(sql, params) ?? [[]];
    }),
    getConnection: vi.fn().mockResolvedValue(conn),
  } as unknown as Pool;
  return { pool, conn, connCalls, poolCalls };
}

describe("generateProjectContracts", () => {
  it("只对已授标结案的 award 生成合同草稿，并写合同编号与审计事件", async () => {
    const award = {
      award_source: "lot",
      award_id: 11,
      version_no: 2,
      lot_id: 8,
      supplier_id: 5,
      amount: "900.00",
      currency: "CNY",
      buyer_id: 25,
      title_zh: "采购学生课桌",
      background: "新学期采购",
      deadline_date: "2026-12-31",
      payment_terms: "验收后 30 天付款",
      lot_no: "LOT-01",
      lot_title: "课桌",
    };
    const { pool, conn, connCalls } = fakeDb({
      conn: (sql) => {
        if (sql.includes("FROM procurement_projects_effective p") && sql.includes("b.user_id = ?")) {
          return [[{ id: 7, status: "closed", close_reason: "awarded" }]];
        }
        if (sql.includes("FROM procurement_awards a") && sql.includes("c.id IS NULL")) {
          return [[award]];
        }
        if (sql.includes("INSERT INTO procurement_contracts")) return [{ insertId: 3 }];
        return [{ affectedRows: 1 }];
      },
    });

    const r = await generateProjectContracts(pool, { projectId: 7, buyerUserId: 42, at: NOW });

    expect(r).toEqual({ ok: true, created: 1, contractIds: [3] });
    const insert = connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_contracts"));
    expect(insert?.[1]).toEqual([
      "TMP-lot-11", 7, 2, "lot", 11, 5, 25, "采购学生课桌 · LOT-01 课桌",
      "新学期采购", "900.00", "CNY", "2026-12-31", "验收后 30 天付款",
      "draft", 42, NOW, NOW,
    ]);
    const renumber = connCalls.find(([sql]) => sql.includes("UPDATE procurement_contracts SET contract_no"));
    expect(renumber?.[1]?.[0]).toMatch(/^OSCT-\d{4}-000003$/);
    expect(connCalls.some(([sql]) => sql.includes("'contract_created'"))).toBe(true);
    expect(conn.commit).toHaveBeenCalledOnce();
  });

  it("未授标结案不能生成合同", async () => {
    const { pool, conn } = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_projects_effective p") ? [[{ id: 7, status: "published", close_reason: null }]] : [[]]
      ),
    });
    const r = await generateProjectContracts(pool, { projectId: 7, buyerUserId: 42, at: NOW });
    expect(r).toEqual({ ok: false, reason: "state_invalid" });
    expect(conn.rollback).toHaveBeenCalled();
  });
});

const CONTRACT = {
  id: 3,
  contract_no: "OSCT-2026-000003",
  project_id: 7,
  version_no: 2,
  award_id: 11,
  supplier_id: 5,
  buyer_user_id: 42,
  status: "draft",
};

describe("transitionContract", () => {
  it("采购方发出草稿合同", async () => {
    const { pool, connCalls } = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contracts c") ? [[CONTRACT]] : [{ affectedRows: 1 }]
      ),
    });
    const r = await transitionContract(pool, { contractId: 3, userId: 42, action: "issue", at: NOW });
    expect(r).toEqual({ ok: true, id: 3, status: "issued" });
    const update = connCalls.find(([sql]) => sql.includes("UPDATE procurement_contracts SET"));
    expect(update?.[0]).toContain("issued_at = ?");
    expect(update?.[1]?.slice(0, 3)).toEqual(["issued", NOW, 42]);
    const event = connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_events"));
    expect(event?.[1]?.[4]).toBe("contract_issued");
  });

  it("中选供应商接受已发出的合同；其他供应商被拒绝", async () => {
    const issued = { ...CONTRACT, status: "issued" };
    const { pool, conn } = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contracts c") ? [[issued]] : [{ affectedRows: 1 }]
      ),
      pool: (sql) => (
        sql.includes("FROM users") ? [[{ supplier_id: 5 }]] : [[]]
      ),
    });
    const ok = await transitionContract(pool, { contractId: 3, userId: 9, action: "accept", at: NOW });
    expect(ok).toEqual({ ok: true, id: 3, status: "accepted" });
    expect(conn.commit).toHaveBeenCalledOnce();

    const other = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contracts c") ? [[issued]] : [{ affectedRows: 1 }]
      ),
      pool: (sql) => (
        sql.includes("FROM users") ? [[{ supplier_id: 99 }]] : [[]]
      ),
    });
    const denied = await transitionContract(other.pool, { contractId: 3, userId: 8, action: "accept", at: NOW });
    expect(denied).toEqual({ ok: false, reason: "forbidden" });
  });

  it("只有已接受合同可确认履约完成，且只有采购方可操作", async () => {
    const accepted = { ...CONTRACT, status: "accepted" };
    const { pool } = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contracts c") ? [[accepted]] : [{ affectedRows: 1 }]
      ),
    });
    expect(await transitionContract(pool, { contractId: 3, userId: 42, action: "complete", at: NOW }))
      .toEqual({ ok: true, id: 3, status: "completed" });
    expect(await transitionContract(pool, { contractId: 3, userId: 9, action: "complete", at: NOW }))
      .toEqual({ ok: false, reason: "forbidden" });
  });

  it("存在未验收的履约节点时不能确认合同完成", async () => {
    const accepted = { ...CONTRACT, status: "accepted" };
    const { pool } = fakeDb({
      conn: (sql) => {
        if (sql.includes("FROM procurement_contracts c")) return [[accepted]];
        if (sql.includes("FROM procurement_contract_milestones")) return [[{ n: 1 }]];
        return [{ affectedRows: 1 }];
      },
    });
    expect(await transitionContract(pool, { contractId: 3, userId: 42, action: "complete", at: NOW }))
      .toEqual({ ok: false, reason: "milestones_pending" });
  });

  it("取消合同必须填写原因", async () => {
    const pool = { getConnection: vi.fn() } as unknown as Pool;
    expect(await transitionContract(pool, { contractId: 3, userId: 42, action: "cancel", at: NOW }))
      .toEqual({ ok: false, reason: "reason_required" });
    expect(pool.getConnection).not.toHaveBeenCalled();
  });
});

describe("contract milestones", () => {
  const MILESTONE_ROW = {
    id: 77,
    contract_id: 3,
    project_id: 7,
    version_no: 2,
    milestone_status: "pending",
    contract_status: "accepted",
    supplier_id: 5,
    buyer_user_id: 42,
  };

  it("采购方在履约中合同下新增节点", async () => {
    const { pool, connCalls } = fakeDb({
      conn: (sql) => {
        if (sql.includes("FROM procurement_contracts c") && sql.includes("b.user_id")) {
          return [[{ id: 3, project_id: 7, version_no: 2, status: "accepted", buyer_user_id: 42 }]];
        }
        if (sql.includes("INSERT INTO procurement_contract_milestones")) return [{ insertId: 77 }];
        return [{ affectedRows: 1 }];
      },
    });
    const r = await createContractMilestone(pool, {
      contractId: 3,
      buyerUserId: 42,
      title: "首批交付",
      description: "全部货物到交付地点",
      dueDate: "2027-01-15",
      at: NOW,
    });
    expect(r).toEqual({ ok: true, id: 77 });
    const insert = connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_contract_milestones"));
    expect(insert?.[1]).toEqual([
      3, 7, "首批交付", "全部货物到交付地点", "2027-01-15",
      null, "none", 42, NOW, NOW,
    ]);
    expect(connCalls.some(([sql]) => sql.includes("contract_milestone_created"))).toBe(true);
  });

  it("节点可登记付款金额并将状态置为待付款，已登记总额不得超过合同金额", async () => {
    const { pool, connCalls } = fakeDb({
      conn: (sql) => {
        if (sql.includes("FROM procurement_contracts c") && sql.includes("b.user_id")) {
          return [[{ id: 3, project_id: 7, version_no: 2, status: "accepted", amount: "1000.00", buyer_user_id: 42 }]];
        }
        if (sql.includes("SELECT COALESCE(SUM(payment_amount), 0) AS total")) return [[{ total: "800.00" }]];
        if (sql.includes("INSERT INTO procurement_contract_milestones")) return [{ insertId: 78 }];
        return [{ affectedRows: 1 }];
      },
    });
    const r = await createContractMilestone(pool, {
      contractId: 3, buyerUserId: 42, title: "尾款节点", paymentAmount: "200.00", at: NOW,
    });
    expect(r).toEqual({ ok: true, id: 78 });
    const insert = connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_contract_milestones"));
    expect(insert?.[1]?.slice(5, 8)).toEqual(["200.00", "pending", 42]);

    const over = fakeDb({
      conn: (sql) => {
        if (sql.includes("FROM procurement_contracts c") && sql.includes("b.user_id")) {
          return [[{ id: 3, project_id: 7, version_no: 2, status: "accepted", amount: "100.00", buyer_user_id: 42 }]];
        }
        if (sql.includes("SELECT COALESCE(SUM(payment_amount), 0) AS total")) return [[{ total: "80.00" }]];
        return [{ affectedRows: 1 }];
      },
    });
    expect(await createContractMilestone(over.pool, {
      contractId: 3, buyerUserId: 42, title: "超限节点", paymentAmount: "30.00", at: NOW,
    })).toEqual({ ok: false, reason: "payment_exceeds_contract" });
  });

  it("供应商提交履约说明，采购方验收通过", async () => {
    const submitDb = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contract_milestones m")
          ? [[MILESTONE_ROW]]
          : [{ affectedRows: 1 }]
      ),
      pool: (sql) => (sql.includes("FROM users") ? [[{ supplier_id: 5 }]] : [[]]),
    });
    const submitted = await transitionContractMilestone(submitDb.pool, {
      milestoneId: 77,
      userId: 9,
      action: "submit",
      note: "已完成首批交付并提供签收单。",
      at: NOW,
    });
    expect(submitted).toEqual({ ok: true, id: 77, status: "submitted" });
    const submitUpdate = submitDb.connCalls.find(([sql]) => sql.includes("UPDATE procurement_contract_milestones"));
    expect(submitUpdate?.[0]).toContain("status = 'submitted'");
    expect(submitUpdate?.[1]).toEqual([
      "已完成首批交付并提供签收单。", 9, NOW, NOW, 77, 3,
    ]);
    const submittedEvent = submitDb.connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_events"));
    expect(submittedEvent?.[1]?.[4]).toBe("contract_milestone_submitted");

    const reviewDb = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contract_milestones m")
          ? [[{ ...MILESTONE_ROW, milestone_status: "submitted" }]]
          : [{ affectedRows: 1 }]
      ),
    });
    const accepted = await transitionContractMilestone(reviewDb.pool, {
      milestoneId: 77,
      userId: 42,
      action: "accept",
      note: "签收单齐全，验收通过。",
      at: NOW,
    });
    expect(accepted).toEqual({ ok: true, id: 77, status: "accepted" });
    const acceptedEvent = reviewDb.connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_events"));
    expect(acceptedEvent?.[1]?.[4]).toBe("contract_milestone_accepted");
  });

  it("退回整改必须填写原因", async () => {
    const pool = { getConnection: vi.fn() } as unknown as Pool;
    expect(await transitionContractMilestone(pool, {
      milestoneId: 77, userId: 42, action: "reject", note: "不行", at: NOW,
    })).toEqual({ ok: false, reason: "note_required" });
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  it("验收通过后可登记付款；供应商无权登记", async () => {
    const payable = {
      ...MILESTONE_ROW,
      milestone_status: "accepted",
      milestone_title: "首批交付",
      reference: "OSPR-2026-000007",
      currency: "CNY",
      payment_amount: "200.00",
      payment_status: "pending",
    };
    const { pool, connCalls } = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contract_milestones m")
          ? [[payable]]
          : [{ affectedRows: 1 }]
      ),
    });
    expect(await transitionContractMilestone(pool, {
      milestoneId: 77, userId: 42, action: "pay", at: NOW,
    })).toEqual({ ok: true, id: 77, status: "accepted" });
    const update = connCalls.find(([sql]) => sql.includes("payment_status = 'paid'"));
    expect(update?.[0]).toContain("paid_by");
    const event = connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_events"));
    expect(event?.[1]?.[4]).toBe("contract_milestone_paid");

    const other = fakeDb({
      conn: (sql) => (
        sql.includes("FROM procurement_contract_milestones m")
          ? [[payable]]
          : [{ affectedRows: 1 }]
      ),
    });
    expect(await transitionContractMilestone(other.pool, {
      milestoneId: 77, userId: 9, action: "pay", at: NOW,
    })).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("listProjectContracts", () => {
  it("供应商只能看到与自己相关的合同；采购方能看到全部并可生成缺失草稿", async () => {
    const pool = fakeDb({
      pool: (sql) => {
        if (sql.includes("SELECT p.id, p.status, p.close_reason")) {
          return [[{ id: 7, status: "closed", close_reason: "awarded", buyer_user_id: 42 }]];
        }
        if (sql.includes("FROM users")) return [[{ supplier_id: 5 }]];
        if (sql.includes("FROM procurement_contracts c")) return [[]];
        if (sql.includes("COUNT(*)") && sql.includes("procurement_award_lots")) return [[{ n: 2 }]];
        return [[]];
      },
    }).pool;

    const supplier = await listProjectContracts(pool, { projectId: 7, userId: 9 });
    expect(supplier.ok).toBe(true);
    if (!supplier.ok) return;
    expect(supplier.canGenerate).toBe(false);
    expect(supplier.contracts).toEqual([]);
    const query = vi.mocked(pool.query).mock.calls.find(([sql]) => (
      String(sql).includes("SELECT c.*, s.company")
    ));
    expect(query?.[1]).toEqual([7, 5]);

    const buyer = await listProjectContracts(pool, { projectId: 7, userId: 42 });
    expect(buyer.ok).toBe(true);
    if (!buyer.ok) return;
    expect(buyer.missingAwards).toBe(2);
    expect(buyer.canGenerate).toBe(true);
  });
});

describe("contract milestone files", () => {
  const row = {
    id: 77, contract_id: 3, project_id: 7, milestone_status: "pending",
    contract_status: "accepted", supplier_id: 5, version_no: 2, reference: "OSPR-2026-000007",
  };

  it("中选供应商可在提交验收前上传履约证据并记录审计", async () => {
    const { pool, connCalls } = fakeDb({
      pool: (sql) => {
        if (sql.includes("SELECT supplier_id FROM users")) return [[{ supplier_id: 5 }]];
        return [[]];
      },
      conn: (sql) => {
        if (sql.includes("FROM procurement_contract_milestones m")) return [[row]];
        if (sql.includes("SELECT COUNT(*) AS n FROM procurement_milestone_files")) return [[{ n: 0 }]];
        if (sql.includes("INSERT INTO procurement_milestone_files")) return [{ insertId: 88 }];
        return [{ affectedRows: 1 }];
      },
    });
    const result = await addContractMilestoneFile(pool, {
      milestoneId: 77, userId: 9, filename: "验收报告.pdf",
      contentType: "application/pdf", buffer: Buffer.from("evidence"), at: NOW,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.id).toBe(88);
      expect(result.fileUrl).toContain("attach_7_9_");
    }
    const insert = connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_milestone_files"));
    const fileKey = String(insert?.[1]?.[3] ?? "");
    expect(fileKey).toMatch(/^attach_7_9_[0-9a-f]{6}_\d+\.pdf$/);
    const event = connCalls.find(([sql]) => sql.includes("INSERT INTO procurement_events"));
    expect(String(event?.[0])).toContain("'contract_milestone_file_added'");
    expect(JSON.parse(String(event?.[1]?.[3] ?? "{}"))).toMatchObject({
      milestoneId: 77,
      filename: "验收报告.pdf",
      sizeBytes: 8,
      fileHash: "ee8250fb76e094b34b471f13a73dbbe51d1ae142e9df59d7c0d31ec20f0a0a8e",
    });
  });

  it("已提交验收的节点不能再补充证据", async () => {
    const { pool } = fakeDb({
      pool: (sql) => {
        if (sql.includes("SELECT supplier_id FROM users")) return [[{ supplier_id: 5 }]];
        return [[]];
      },
      conn: (sql) => {
        if (sql.includes("FROM procurement_contract_milestones m")) {
          return [[{ ...row, milestone_status: "submitted" }]];
        }
        return [{ affectedRows: 1 }];
      },
    });
    expect(await addContractMilestoneFile(pool, {
      milestoneId: 77, userId: 9, filename: "x.pdf",
      contentType: "application/pdf", buffer: Buffer.from("evidence"), at: NOW,
    })).toEqual({ ok: false, reason: "state_invalid" });
  });

  it("提交验收前供应商可移除自己的证据文件并写审计", async () => {
    const { pool, connCalls } = fakeDb({
      pool: (sql) => {
        if (sql.includes("SELECT supplier_id FROM users")) return [[{ supplier_id: 5 }]];
        return [[]];
      },
      conn: (sql) => {
        if (sql.includes("FROM procurement_milestone_files f")) {
          return [[{
            id: 88, file_key: "attach_7_9_abc_123.pdf", filename: "验收报告.pdf",
            file_hash: "hash", milestone_status: "pending",
            contract_status: "accepted", supplier_id: 5, project_id: 7, version_no: 2,
          }]];
        }
        return [{ affectedRows: 1 }];
      },
    });
    expect(await deleteContractMilestoneFile(pool, {
      milestoneId: 77, fileId: 88, userId: 9,
    })).toEqual({ ok: true });
    expect(connCalls.some(([sql]) => sql.includes("DELETE FROM procurement_milestone_files"))).toBe(true);
    const event = connCalls.find(([sql]) => sql.includes("contract_milestone_file_deleted"));
    expect(String(event?.[0])).toContain("'contract_milestone_file_deleted'");
  });
});

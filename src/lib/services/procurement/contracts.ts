/**
 * 中标合同确认与基础履约状态。
 *
 * 每条 award 最多生成一份合同：draft → issued → accepted → completed；
 * draft / issued 阶段采购方可取消。合同不替代原始需求、报价和授标记录，
 * 所有状态变更在 procurement_events 追加审计事件。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  CONTRACT_STATUS,
  PROJECT_CLOSE_REASON,
  PROJECT_STATUS,
} from "@/shared/constants/procurement";
import { formatContractNo } from "./reference";
import { resolveSupplierIdForUser } from "./responses-shared";

export interface ContractView {
  id: number;
  contractNo: string;
  projectId: number;
  awardSource: "single" | "lot";
  awardId: number;
  supplierId: number;
  supplierName: string;
  title: string;
  scope: string;
  amount: string | null;
  currency: string;
  deliveryDueDate: string;
  paymentTerms: string;
  status: string;
  createdAt: number;
  issuedAt: number | null;
  acceptedAt: number | null;
  completedAt: number | null;
  cancelledAt: number | null;
  cancelReason: string;
}

interface ContractRow extends RowDataPacket {
  id: number;
  contract_no: string;
  project_id: number;
  award_source: string;
  award_id: number;
  supplier_id: number;
  supplier_company: string | null;
  title: string;
  scope: string | null;
  amount: string | number | null;
  currency: string | null;
  delivery_due_date: Date | string | null;
  payment_terms: string | null;
  status: string;
  created_at: number;
  issued_at: number | null;
  accepted_at: number | null;
  completed_at: number | null;
  cancelled_at: number | null;
  cancel_reason: string | null;
}

function dateStr(value: Date | string | null): string {
  if (!value) return "";
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function contractViewOf(row: ContractRow): ContractView {
  return {
    id: Number(row.id),
    contractNo: String(row.contract_no ?? ""),
    projectId: Number(row.project_id),
    awardSource: String(row.award_source) === "lot" ? "lot" : "single",
    awardId: Number(row.award_id),
    supplierId: Number(row.supplier_id),
    supplierName: String(row.supplier_company ?? ""),
    title: String(row.title ?? ""),
    scope: String(row.scope ?? ""),
    amount: row.amount == null ? null : String(row.amount),
    currency: String(row.currency ?? ""),
    deliveryDueDate: dateStr(row.delivery_due_date),
    paymentTerms: String(row.payment_terms ?? ""),
    status: String(row.status ?? CONTRACT_STATUS.DRAFT),
    createdAt: Number(row.created_at ?? 0),
    issuedAt: row.issued_at == null ? null : Number(row.issued_at),
    acceptedAt: row.accepted_at == null ? null : Number(row.accepted_at),
    completedAt: row.completed_at == null ? null : Number(row.completed_at),
    cancelledAt: row.cancelled_at == null ? null : Number(row.cancelled_at),
    cancelReason: String(row.cancel_reason ?? ""),
  };
}

export async function listProjectContracts(
  db: Pool,
  input: { projectId: number; userId: number },
): Promise<
  | { ok: true; contracts: ContractView[]; canGenerate: boolean; missingAwards: number }
  | { ok: false; reason: "not_found" | "forbidden" }
> {
  const [projectRows] = await db.query(
    `SELECT p.id, p.status, p.close_reason, b.user_id AS buyer_user_id
       FROM procurement_projects p
       JOIN procurement_buyers b ON b.id = p.buyer_id
      WHERE p.id = ? LIMIT 1`,
    [input.projectId],
  );
  const project = (projectRows as RowDataPacket[])[0];
  if (!project) return { ok: false, reason: "not_found" };
  const isOwner = Number(project.buyer_user_id) === input.userId;
  let supplierId: number | null = null;
  if (!isOwner) {
    supplierId = await resolveSupplierIdForUser(db, input.userId);
    if (!supplierId) return { ok: false, reason: "forbidden" };
  }
  const [rows] = await db.query(
    `SELECT c.*, s.company AS supplier_company
       FROM procurement_contracts c
       LEFT JOIN supplier s ON s.id = c.supplier_id
      WHERE c.project_id = ?
        ${isOwner ? "" : "AND c.supplier_id = ?"}
      ORDER BY c.id`,
    isOwner ? [input.projectId] : [input.projectId, supplierId],
  );
  let missingAwards = 0;
  if (isOwner) {
    const [missingRows] = await db.query(
      `SELECT
         (SELECT COUNT(*)
            FROM procurement_awards a
            LEFT JOIN procurement_contracts c
              ON c.award_source = 'single' AND c.award_id = a.id
           WHERE a.project_id = ? AND a.kind = 'award' AND c.id IS NULL)
         +
         (SELECT COUNT(*)
            FROM procurement_award_lots al
            LEFT JOIN procurement_contracts c
              ON c.award_source = 'lot' AND c.award_id = al.id
           WHERE al.project_id = ? AND c.id IS NULL) AS n`,
      [input.projectId, input.projectId],
    );
    missingAwards = Number((missingRows as Array<{ n: number }>)[0]?.n ?? 0);
  }
  return {
    ok: true,
    contracts: (rows as ContractRow[]).map(contractViewOf),
    canGenerate: isOwner
      && String(project.status) === PROJECT_STATUS.CLOSED
      && String(project.close_reason ?? "") === PROJECT_CLOSE_REASON.AWARDED
      && missingAwards > 0,
    missingAwards,
  };
}

export type GenerateContractsResult =
  | { ok: true; created: number; contractIds: number[] }
  | { ok: false; reason: "not_found" | "forbidden" | "state_invalid" };

/** 为此项目所有尚无合同的 award 生成合同草稿；可重复调用，不会重复生成。 */
export async function generateProjectContracts(
  db: Pool,
  input: { projectId: number; buyerUserId: number; at?: number },
): Promise<GenerateContractsResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [projectRows] = await conn.query(
      `SELECT p.id, p.status, p.close_reason
         FROM procurement_projects p
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE p.id = ? AND b.user_id = ? FOR UPDATE`,
      [input.projectId, input.buyerUserId],
    );
    const project = (projectRows as RowDataPacket[])[0];
    if (!project) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (
      String(project.status) !== PROJECT_STATUS.CLOSED
      || String(project.close_reason ?? "") !== PROJECT_CLOSE_REASON.AWARDED
    ) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const [awardRows] = await conn.query(
      `SELECT 'single' AS award_source, a.id AS award_id, a.version_no, NULL AS lot_id,
              a.supplier_id, a.amount, a.currency,
              p.buyer_id, p.title_zh, p.background, p.deadline_date, p.payment_terms,
              NULL AS lot_no, NULL AS lot_title
         FROM procurement_awards a
         JOIN procurement_projects p ON p.id = a.project_id
         LEFT JOIN procurement_contracts c
           ON c.award_source = 'single' AND c.award_id = a.id
        WHERE a.project_id = ? AND a.kind = 'award' AND c.id IS NULL
        UNION ALL
        SELECT 'lot' AS award_source, al.id AS award_id, al.version_no, al.lot_id,
               al.supplier_id, al.amount, al.currency,
               p.buyer_id, p.title_zh, p.background, p.deadline_date, p.payment_terms,
               l.lot_no, l.title AS lot_title
          FROM procurement_award_lots al
          JOIN procurement_projects p ON p.id = al.project_id
          JOIN procurement_lots l ON l.id = al.lot_id
          LEFT JOIN procurement_contracts c
            ON c.award_source = 'lot' AND c.award_id = al.id
         WHERE al.project_id = ? AND c.id IS NULL
        ORDER BY award_source, award_id`,
      [input.projectId, input.projectId],
    );
    const contractIds: number[] = [];
    for (const raw of awardRows as RowDataPacket[]) {
      const awardSource = String(raw.award_source) === "lot" ? "lot" : "single";
      const lotSuffix = raw.lot_no
        ? ` · ${String(raw.lot_no)}${raw.lot_title ? ` ${String(raw.lot_title)}` : ""}`
        : "";
      const title = `${String(raw.title_zh ?? "采购合同")}${lotSuffix}`.slice(0, 300);
      const [ins] = await conn.query(
        `INSERT INTO procurement_contracts
           (contract_no, project_id, version_no, award_source, award_id, supplier_id, buyer_id,
            title, scope, amount, currency, delivery_due_date, payment_terms,
            status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `TMP-${awardSource}-${Number(raw.award_id)}`,
          input.projectId,
          Number(raw.version_no),
          awardSource,
          Number(raw.award_id),
          Number(raw.supplier_id),
          Number(raw.buyer_id),
          title,
          String(raw.background ?? raw.title_zh ?? "").slice(0, 4000),
          raw.amount == null ? null : String(raw.amount),
          raw.currency == null ? null : String(raw.currency),
          raw.deadline_date ?? null,
          raw.payment_terms == null ? null : String(raw.payment_terms).slice(0, 500),
          CONTRACT_STATUS.DRAFT,
          input.buyerUserId,
          at,
          at,
        ],
      );
      const contractId = Number((ins as { insertId?: number }).insertId ?? 0);
      const contractNo = formatContractNo(contractId, at);
      await conn.query(
        "UPDATE procurement_contracts SET contract_no = ? WHERE id = ?",
        [contractNo, contractId],
      );
      await conn.query(
        `INSERT INTO procurement_events
           (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
         VALUES (?, ?, 'buyer', ?, 'contract_created', ?, ?)`,
        [
          input.projectId,
          Number(raw.version_no),
          input.buyerUserId,
          JSON.stringify({
            contractId,
            contractNo,
            awardSource,
            awardId: Number(raw.award_id),
          }),
          at,
        ],
      );
      contractIds.push(contractId);
    }
    await conn.commit();
    return { ok: true, created: contractIds.length, contractIds };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export type ContractAction = "issue" | "accept" | "complete" | "cancel";

export type TransitionContractResult =
  | { ok: true; id: number; status: string }
  | {
      ok: false;
      reason: "not_found" | "forbidden" | "state_invalid" | "reason_required";
    };

export async function transitionContract(
  db: Pool,
  input: {
    contractId: number;
    userId: number;
    action: ContractAction;
    reason?: string;
    at?: number;
  },
): Promise<TransitionContractResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const reason = String(input.reason ?? "").trim();
  if (input.action === "cancel" && reason.length < 4) {
    return { ok: false, reason: "reason_required" };
  }
  const actorSupplierId = input.action === "accept"
    ? await resolveSupplierIdForUser(db, input.userId)
    : null;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT c.*, b.user_id AS buyer_user_id
         FROM procurement_contracts c
         JOIN procurement_projects p ON p.id = c.project_id
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE c.id = ? FOR UPDATE`,
      [input.contractId],
    );
    const row = (rows as RowDataPacket[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    const isOwner = Number(row.buyer_user_id) === input.userId;
    const isSupplier = actorSupplierId != null && Number(row.supplier_id) === actorSupplierId;
    const status = String(row.status);
    const allowed =
      (input.action === "issue" && isOwner && status === CONTRACT_STATUS.DRAFT)
      || (input.action === "accept" && isSupplier && status === CONTRACT_STATUS.ISSUED)
      || (input.action === "complete" && isOwner && status === CONTRACT_STATUS.ACCEPTED)
      || (
        input.action === "cancel"
        && isOwner
        && (status === CONTRACT_STATUS.DRAFT || status === CONTRACT_STATUS.ISSUED)
      );
    if (!allowed) {
      await conn.rollback();
      return { ok: false, reason: isOwner || isSupplier ? "state_invalid" : "forbidden" };
    }
    const nextStatus =
      input.action === "issue" ? CONTRACT_STATUS.ISSUED
        : input.action === "accept" ? CONTRACT_STATUS.ACCEPTED
          : input.action === "complete" ? CONTRACT_STATUS.COMPLETED
            : CONTRACT_STATUS.CANCELLED;
    const stampByAction: Record<ContractAction, { column: string; byColumn: string }> = {
      issue: { column: "issued_at", byColumn: "issued_by" },
      accept: { column: "accepted_at", byColumn: "accepted_by" },
      complete: { column: "completed_at", byColumn: "completed_by" },
      cancel: { column: "cancelled_at", byColumn: "cancelled_by" },
    };
    const stamp = stampByAction[input.action];
    const sets = [
      "status = ?",
      `${stamp.column} = ?`,
      `${stamp.byColumn} = ?`,
      "updated_at = ?",
      ...(input.action === "cancel" ? ["cancel_reason = ?"] : []),
    ];
    const params: unknown[] = [nextStatus, at, input.userId, at];
    if (input.action === "cancel") params.push(reason.slice(0, 255));
    params.push(input.contractId);
    await conn.query(`UPDATE procurement_contracts SET ${sets.join(", ")} WHERE id = ?`, params);
    const eventKind: Record<ContractAction, string> = {
      issue: "contract_issued",
      accept: "contract_accepted",
      complete: "contract_completed",
      cancel: "contract_cancelled",
    };
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        Number(row.project_id),
        Number(row.version_no),
        input.action === "accept" ? "supplier" : "buyer",
        input.userId,
        eventKind[input.action],
        JSON.stringify({
          contractId: Number(row.id),
          contractNo: String(row.contract_no),
          action: input.action,
          ...(input.action === "cancel" ? { reason: reason.slice(0, 255) } : {}),
        }),
        at,
      ],
    );
    await conn.commit();
    return { ok: true, id: Number(row.id), status: nextStatus };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

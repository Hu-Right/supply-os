/**
 * 中标合同确认与基础履约状态。
 *
 * 每条 award 最多生成一份合同：draft → issued → accepted → completed；
 * draft / issued 阶段采购方可取消。合同不替代原始需求、报价和授标记录，
 * 所有状态变更在 procurement_events 追加审计事件。
 */
import { createHash, randomBytes } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  CONTRACT_STATUS,
  PROJECT_CLOSE_REASON,
  PROJECT_STATUS,
} from "@/shared/constants/procurement";
import { formatContractNo } from "./reference";
import { resolveSupplierIdForUser } from "./responses-shared";
import { notifySupplier } from "./awards";
import { pushNotificationSafe } from "@/lib/services/notifications";
import {
  deleteProcurementFile,
  PROCUREMENT_FILE_URL_PREFIX,
  saveProcurementFile,
} from "@/lib/services/file-upload";
import { ALLOWED_ATTACHMENT_TYPES, MAX_ATTACHMENT_SIZE } from "./attachments";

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
  milestones: ContractMilestoneView[];
}

export interface ContractMilestoneView {
  id: number;
  title: string;
  description: string;
  dueDate: string;
  status: "pending" | "submitted" | "accepted" | "rejected";
  submissionNote: string;
  submittedAt: number | null;
  reviewNote: string;
  reviewedAt: number | null;
  createdAt: number;
  paymentAmount: string | null;
  paymentStatus: "none" | "pending" | "paid";
  paidAt: number | null;
  files: ContractMilestoneFileView[];
}

export interface ContractMilestoneFileView {
  id: number;
  filename: string;
  fileUrl: string;
  fileHash: string;
  sizeBytes: number;
  uploadedAt: number;
}

interface ContractMilestoneRow extends RowDataPacket {
  id: number;
  contract_id: number;
  title: string;
  description: string | null;
  due_date: Date | string | null;
  status: string;
  submission_note: string | null;
  submitted_at: number | null;
  review_note: string | null;
  reviewed_at: number | null;
  created_at: number;
  payment_amount: string | number | null;
  payment_status: string | null;
  paid_at: number | null;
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
    milestones: [],
  };
}

function milestoneViewOf(row: ContractMilestoneRow): ContractMilestoneView {
  const status = String(row.status);
  return {
    id: Number(row.id),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    dueDate: dateStr(row.due_date),
    status: status === "submitted" || status === "accepted" || status === "rejected"
      ? status
      : "pending",
    submissionNote: String(row.submission_note ?? ""),
    submittedAt: row.submitted_at == null ? null : Number(row.submitted_at),
    reviewNote: String(row.review_note ?? ""),
    reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
    createdAt: Number(row.created_at ?? 0),
    paymentAmount: row.payment_amount == null ? null : String(row.payment_amount),
    paymentStatus: row.payment_status === "pending" || row.payment_status === "paid"
      ? row.payment_status
      : "none",
    paidAt: row.paid_at == null ? null : Number(row.paid_at),
    files: [],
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
       FROM procurement_projects_effective p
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
  const contracts = (rows as ContractRow[]).map(contractViewOf);
  const contractIds = contracts.map((contract) => contract.id);
  if (contractIds.length > 0) {
    const [milestoneRows] = await db.query(
      `SELECT id, contract_id, title, description, due_date, status, submission_note,
              submitted_at, review_note, reviewed_at, created_at,
              payment_amount, payment_status, paid_at
         FROM procurement_contract_milestones
        WHERE contract_id IN (${contractIds.map(() => "?").join(",")})
        ORDER BY due_date IS NULL, due_date, id`,
      contractIds,
    );
    const byContract = new Map<number, ContractMilestoneView[]>();
    for (const milestone of (milestoneRows as ContractMilestoneRow[])) {
      const list = byContract.get(Number(milestone.contract_id)) ?? [];
      list.push(milestoneViewOf(milestone));
      byContract.set(Number(milestone.contract_id), list);
    }
    for (const contract of contracts) {
      contract.milestones = byContract.get(contract.id) ?? [];
    }
    const milestoneIds = contracts.flatMap((contract) => contract.milestones.map((milestone) => milestone.id));
    if (milestoneIds.length > 0) {
      const [fileRows] = await db.query(
        `SELECT id, milestone_id, filename, file_key, file_hash, size_bytes, uploaded_at
           FROM procurement_milestone_files
          WHERE milestone_id IN (${milestoneIds.map(() => "?").join(",")})
          ORDER BY id`,
        milestoneIds,
      );
      const filesByMilestone = new Map<number, ContractMilestoneFileView[]>();
      for (const file of fileRows as Array<{
        id: number;
        milestone_id: number;
        filename: string;
        file_key: string;
        file_hash: string;
        size_bytes: number;
        uploaded_at: number;
      }>) {
        const list = filesByMilestone.get(Number(file.milestone_id)) ?? [];
        list.push({
          id: Number(file.id),
          filename: String(file.filename),
          fileUrl: `${PROCUREMENT_FILE_URL_PREFIX}/${String(file.file_key)}`,
          fileHash: String(file.file_hash),
          sizeBytes: Number(file.size_bytes),
          uploadedAt: Number(file.uploaded_at),
        });
        filesByMilestone.set(Number(file.milestone_id), list);
      }
      for (const contract of contracts) {
        for (const milestone of contract.milestones) {
          milestone.files = filesByMilestone.get(milestone.id) ?? [];
        }
      }
    }
  }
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
    contracts,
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
         FROM procurement_projects_effective p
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
              p.buyer_id, COALESCE(NULLIF(n.title_zh, ''), p.title_zh) AS title_zh,
              COALESCE(NULLIF(n.content_zh, ''), NULLIF(n.content_orig, ''), p.background) AS background,
              p.deadline_date, COALESCE(NULLIF(n.payment_terms, ''), p.payment_terms) AS payment_terms,
              NULL AS lot_no, NULL AS lot_title
         FROM procurement_awards a
         JOIN procurement_projects_effective p ON p.id = a.project_id
         LEFT JOIN notice n ON n.id = p.notice_pk
         LEFT JOIN procurement_contracts c
           ON c.award_source = 'single' AND c.award_id = a.id
        WHERE a.project_id = ? AND a.kind = 'award' AND c.id IS NULL
        UNION ALL
        SELECT 'lot' AS award_source, al.id AS award_id, al.version_no, al.lot_id,
               al.supplier_id, al.amount, al.currency,
               p.buyer_id, COALESCE(NULLIF(n.title_zh, ''), p.title_zh) AS title_zh,
               COALESCE(NULLIF(n.content_zh, ''), NULLIF(n.content_orig, ''), p.background) AS background,
               p.deadline_date, COALESCE(NULLIF(n.payment_terms, ''), p.payment_terms) AS payment_terms,
               l.lot_no, l.title AS lot_title
          FROM procurement_award_lots al
          JOIN procurement_projects_effective p ON p.id = al.project_id
          LEFT JOIN notice n ON n.id = p.notice_pk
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
      reason:
        | "not_found"
        | "forbidden"
        | "state_invalid"
        | "reason_required"
        | "milestones_pending";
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
      `SELECT c.*, p.reference, b.user_id AS buyer_user_id
         FROM procurement_contracts c
         JOIN procurement_projects_effective p ON p.id = c.project_id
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
    if (input.action === "complete") {
      const [pendingRows] = await conn.query(
        "SELECT COUNT(*) AS n FROM procurement_contract_milestones WHERE contract_id = ? AND status <> 'accepted'",
        [input.contractId],
      );
      if (Number((pendingRows as Array<{ n: number }>)[0]?.n ?? 0) > 0) {
        await conn.rollback();
        return { ok: false, reason: "milestones_pending" };
      }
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
    const reference = String(row.reference ?? "");
    if (input.action === "issue") {
      await notifySupplier(db, {
        supplierId: Number(row.supplier_id),
        type: "procurement.contract_issued",
        link: `/rfq/${Number(row.project_id)}/quote#contracts`,
        projectId: Number(row.project_id),
        payload: { reference, contractNo: String(row.contract_no) },
        dedupeKey: `procurement.contract_issued:${Number(row.id)}`,
      });
    } else if (input.action === "accept") {
      await pushNotificationSafe(db, {
        userId: Number(row.buyer_user_id),
        type: "procurement.contract_accepted",
        title: "",
        link: `/rfq/${Number(row.project_id)}/responses#contracts`,
        refId: Number(row.project_id),
        payload: { reference, contractNo: String(row.contract_no) },
        dedupeKey: `procurement.contract_accepted:${Number(row.id)}`,
      });
    } else if (input.action === "complete") {
      await notifySupplier(db, {
        supplierId: Number(row.supplier_id),
        type: "procurement.contract_completed",
        link: `/rfq/${Number(row.project_id)}/quote#contracts`,
        projectId: Number(row.project_id),
        payload: { reference, contractNo: String(row.contract_no) },
        dedupeKey: `procurement.contract_completed:${Number(row.id)}`,
      });
    } else if (input.action === "cancel") {
      await notifySupplier(db, {
        supplierId: Number(row.supplier_id),
        type: "procurement.contract_cancelled",
        link: `/rfq/${Number(row.project_id)}/quote#contracts`,
        projectId: Number(row.project_id),
        payload: {
          reference,
          contractNo: String(row.contract_no),
          reason: reason.slice(0, 255),
        },
        dedupeKey: `procurement.contract_cancelled:${Number(row.id)}:${at}`,
      });
    }
    return { ok: true, id: Number(row.id), status: nextStatus };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export type CreateMilestoneResult =
  | { ok: true; id: number }
  | {
      ok: false;
      reason:
        | "invalid_content"
        | "not_found"
        | "forbidden"
        | "state_invalid"
        | "payment_exceeds_contract";
    };

/** 采购方在已接受的合同下创建履约节点（到期日/说明均可选）。 */
export async function createContractMilestone(
  db: Pool,
  input: {
    contractId: number;
    buyerUserId: number;
    title: string;
    description?: string;
    dueDate?: string | null;
    paymentAmount?: string | number | null;
    at?: number;
  },
): Promise<CreateMilestoneResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const title = String(input.title ?? "").trim();
  const description = String(input.description ?? "").trim();
  const dueDate = input.dueDate == null ? "" : String(input.dueDate).trim();
  const paymentAmount = input.paymentAmount == null || String(input.paymentAmount).trim() === ""
    ? null
    : Number(input.paymentAmount);
  if (
    title.length < 2
    || title.length > 200
    || description.length > 1000
    || (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate))
    || (paymentAmount != null && (!Number.isFinite(paymentAmount) || paymentAmount <= 0 || paymentAmount > 1e12))
  ) {
    return { ok: false, reason: "invalid_content" };
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT c.id, c.project_id, c.version_no, c.status, c.amount, b.user_id AS buyer_user_id
         FROM procurement_contracts c
         JOIN procurement_projects_effective p ON p.id = c.project_id
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE c.id = ? FOR UPDATE`,
      [input.contractId],
    );
    const contract = (rows as RowDataPacket[])[0];
    if (!contract) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (Number(contract.buyer_user_id) !== input.buyerUserId) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (String(contract.status) !== CONTRACT_STATUS.ACCEPTED) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const paymentStatus = paymentAmount == null ? "none" : "pending";
    if (paymentAmount != null && contract.amount != null) {
      const [sumRows] = await conn.query(
        "SELECT COALESCE(SUM(payment_amount), 0) AS total FROM procurement_contract_milestones WHERE contract_id = ?",
        [input.contractId],
      );
      const existingTotal = Number((sumRows as Array<{ total?: string | number }>)[0]?.total ?? 0);
      if (existingTotal + paymentAmount > Number(contract.amount) + 0.0001) {
        await conn.rollback();
        return { ok: false, reason: "payment_exceeds_contract" };
      }
    }
    const [ins] = await conn.query(
      `INSERT INTO procurement_contract_milestones
         (contract_id, project_id, title, description, due_date, status,
          payment_amount, payment_status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      [
        input.contractId,
        Number(contract.project_id),
        title,
        description || null,
        dueDate || null,
        paymentAmount == null ? null : paymentAmount.toFixed(2),
        paymentStatus,
        input.buyerUserId,
        at,
        at,
      ],
    );
    const id = Number((ins as { insertId?: number }).insertId ?? 0);
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'buyer', ?, 'contract_milestone_created', ?, ?)`,
      [
        Number(contract.project_id),
        Number(contract.version_no),
        input.buyerUserId,
        JSON.stringify({
          contractId: input.contractId,
          milestoneId: id,
          title,
          ...(paymentAmount == null ? {} : { paymentAmount: paymentAmount.toFixed(2) }),
        }),
        at,
      ],
    );
    await conn.commit();
    return { ok: true, id };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export type MilestoneAction = "submit" | "accept" | "reject" | "pay";

export type TransitionMilestoneResult =
  | { ok: true; id: number; status: string }
  | {
      ok: false;
      reason: "not_found" | "forbidden" | "state_invalid" | "note_required";
    };

export async function transitionContractMilestone(
  db: Pool,
  input: {
    milestoneId: number;
    userId: number;
    action: MilestoneAction;
    note?: string;
    at?: number;
  },
): Promise<TransitionMilestoneResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const note = String(input.note ?? "").trim();
  if (
    ((input.action === "submit" || input.action === "reject") && note.length < 4)
    || note.length > 1000
  ) {
    return { ok: false, reason: "note_required" };
  }
  const actorSupplierId = input.action === "submit"
    ? await resolveSupplierIdForUser(db, input.userId)
    : null;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT m.id, m.contract_id, m.project_id, m.title AS milestone_title,
              m.status AS milestone_status, m.payment_amount, m.payment_status,
              c.status AS contract_status, c.supplier_id, c.version_no, c.currency,
              p.reference,
              b.user_id AS buyer_user_id
         FROM procurement_contract_milestones m
         JOIN procurement_contracts c ON c.id = m.contract_id
         JOIN procurement_projects_effective p ON p.id = c.project_id
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE m.id = ? FOR UPDATE`,
      [input.milestoneId],
    );
    const row = (rows as RowDataPacket[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    const isOwner = Number(row.buyer_user_id) === input.userId;
    const isSupplier = actorSupplierId != null && Number(row.supplier_id) === actorSupplierId;
    const status = String(row.milestone_status);
    const allowed =
      (input.action === "submit" && isSupplier && (status === "pending" || status === "rejected"))
      || (input.action === "accept" && isOwner && status === "submitted")
      || (input.action === "reject" && isOwner && status === "submitted")
      || (
        input.action === "pay"
        && isOwner
        && status === "accepted"
        && Number(row.payment_amount ?? 0) > 0
        && String(row.payment_status ?? "") !== "paid"
      );
    if (!allowed || String(row.contract_status) !== CONTRACT_STATUS.ACCEPTED) {
      await conn.rollback();
      return { ok: false, reason: isOwner || isSupplier ? "state_invalid" : "forbidden" };
    }
    const nextStatus =
      input.action === "submit" ? "submitted"
        : input.action === "accept" || input.action === "pay" ? "accepted"
          : "rejected";
    if (input.action === "submit") {
      await conn.query(
        `UPDATE procurement_contract_milestones
            SET status = 'submitted', submission_note = ?, submitted_by = ?, submitted_at = ?,
                review_note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = ?
          WHERE id = ? AND contract_id = ? AND status IN ('pending','rejected')`,
        [note, input.userId, at, at, input.milestoneId, Number(row.contract_id)],
      );
    } else if (input.action === "pay") {
      await conn.query(
        `UPDATE procurement_contract_milestones
            SET payment_status = 'paid', paid_by = ?, paid_at = ?, updated_at = ?
          WHERE id = ? AND contract_id = ? AND status = 'accepted'
            AND payment_status = 'pending' AND payment_amount > 0`,
        [input.userId, at, at, input.milestoneId, Number(row.contract_id)],
      );
    } else {
      await conn.query(
        `UPDATE procurement_contract_milestones
            SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
          WHERE id = ? AND contract_id = ? AND status = 'submitted'`,
        [
          nextStatus,
          note || null,
          input.userId,
          at,
          at,
          input.milestoneId,
          Number(row.contract_id),
        ],
      );
    }
    const eventKind =
      input.action === "submit" ? "contract_milestone_submitted"
        : input.action === "accept" ? "contract_milestone_accepted"
          : input.action === "reject" ? "contract_milestone_rejected"
            : "contract_milestone_paid";
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        Number(row.project_id),
        Number(row.version_no),
        input.action === "submit" ? "supplier" : "buyer",
        input.userId,
        eventKind,
        JSON.stringify({
          contractId: Number(row.contract_id),
          milestoneId: Number(row.id),
          ...(note ? { note } : {}),
          ...(input.action === "pay"
            ? {
                paymentAmount: String(row.payment_amount ?? ""),
                currency: String(row.currency ?? ""),
              }
            : {}),
        }),
        at,
      ],
    );
    await conn.commit();
    const reference = String(row.reference ?? "");
    if (input.action === "submit") {
      await pushNotificationSafe(db, {
        userId: Number(row.buyer_user_id),
        type: "procurement.milestone_submitted",
        title: "",
        link: `/rfq/${Number(row.project_id)}/responses#contracts`,
        refId: Number(row.project_id),
        payload: { reference, milestoneTitle: String(row.milestone_title ?? "") },
        dedupeKey: `procurement.milestone_submitted:${Number(row.id)}:${at}`,
      });
    } else if (input.action === "pay") {
      await notifySupplier(db, {
        supplierId: Number(row.supplier_id),
        type: "procurement.milestone_paid",
        link: `/rfq/${Number(row.project_id)}/quote#contracts`,
        projectId: Number(row.project_id),
        payload: {
          reference,
          milestoneTitle: String(row.milestone_title ?? ""),
          paymentAmount: String(row.payment_amount ?? ""),
          currency: String(row.currency ?? ""),
        },
        dedupeKey: `procurement.milestone_paid:${Number(row.id)}:${at}`,
      });
    } else {
      await notifySupplier(db, {
        supplierId: Number(row.supplier_id),
        type: input.action === "accept"
          ? "procurement.milestone_accepted"
          : "procurement.milestone_rejected",
        link: `/rfq/${Number(row.project_id)}/quote#contracts`,
        projectId: Number(row.project_id),
        payload: { reference, milestoneTitle: String(row.milestone_title ?? "") },
        dedupeKey: `procurement.milestone_${input.action}:${Number(row.id)}:${at}`,
      });
    }
    return { ok: true, id: Number(row.id), status: nextStatus };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export type AddMilestoneFileResult =
  | { ok: true; id: number; fileUrl: string }
  | {
      ok: false;
      reason:
        | "not_found"
        | "forbidden"
        | "state_invalid"
        | "bad_type"
        | "too_large"
        | "too_many";
    };

/**
 * 供应商为尚未送出验收的履约节点上传证据文件。
 * 提交后证据冻结；退回后可补充；合计最多 8 个文件。
 */
export async function addContractMilestoneFile(
  db: Pool,
  input: {
    milestoneId: number;
    userId: number;
    filename: string;
    contentType: string;
    buffer: Buffer;
    at?: number;
  },
): Promise<AddMilestoneFileResult> {
  if (!ALLOWED_ATTACHMENT_TYPES.includes(input.contentType)) {
    return { ok: false, reason: "bad_type" };
  }
  if (input.buffer.length > MAX_ATTACHMENT_SIZE) return { ok: false, reason: "too_large" };
  const supplierId = await resolveSupplierIdForUser(db, input.userId);
  if (!supplierId) return { ok: false, reason: "forbidden" };
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT m.id, m.contract_id, m.project_id, m.status AS milestone_status,
              c.status AS contract_status, c.supplier_id, c.version_no, p.reference
         FROM procurement_contract_milestones m
         JOIN procurement_contracts c ON c.id = m.contract_id
         JOIN procurement_projects_effective p ON p.id = c.project_id
        WHERE m.id = ? FOR UPDATE`,
      [input.milestoneId],
    );
    const row = (rows as RowDataPacket[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (Number(row.supplier_id) !== supplierId) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    const milestoneStatus = String(row.milestone_status);
    if (
      String(row.contract_status) !== CONTRACT_STATUS.ACCEPTED
      || (milestoneStatus !== "pending" && milestoneStatus !== "rejected")
    ) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const [countRows] = await conn.query(
      "SELECT COUNT(*) AS n FROM procurement_milestone_files WHERE milestone_id = ?",
      [input.milestoneId],
    );
    if (Number((countRows as Array<{ n: number }>)[0]?.n ?? 0) >= 8) {
      await conn.rollback();
      return { ok: false, reason: "too_many" };
    }
    const filename = input.filename.trim().slice(0, 255) || "evidence";
    const ext = {
      "application/pdf": "pdf",
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "application/msword": "doc",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
      "application/vnd.ms-excel": "xls",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
      "application/zip": "zip",
    }[input.contentType] ?? "bin";
    const fileKey = `attach_${Number(row.project_id)}_${input.userId}_${randomBytes(3).toString("hex")}_${Date.now()}.${ext}`;
    const fileHash = createHash("sha256").update(input.buffer).digest("hex");
    const saved = await saveProcurementFile({
      filename: fileKey,
      buffer: input.buffer,
      contentType: input.contentType,
      uploadedBy: input.userId,
    });
    const [ins] = await conn.query(
      `INSERT INTO procurement_milestone_files
         (milestone_id, project_id, filename, file_key, content_type, file_hash,
          size_bytes, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.milestoneId,
        Number(row.project_id),
        filename,
        saved.filename,
        input.contentType,
        fileHash,
        input.buffer.length,
        input.userId,
        at,
      ],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'supplier', ?, 'contract_milestone_file_added', ?, ?)`,
      [
        Number(row.project_id),
        Number(row.version_no),
        input.userId,
        JSON.stringify({
          contractId: Number(row.contract_id),
          milestoneId: input.milestoneId,
          filename,
          fileHash,
          sizeBytes: input.buffer.length,
        }),
        at,
      ],
    );
    await conn.commit();
    return { ok: true, id: Number((ins as { insertId?: number }).insertId ?? 0), fileUrl: saved.url };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export type DeleteMilestoneFileResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "forbidden" | "state_invalid" };

/** 供应商在提交验收前可移除自己的证据文件；移除后同时清 upload_files 字节。 */
export async function deleteContractMilestoneFile(
  db: Pool,
  input: { milestoneId: number; fileId: number; userId: number },
): Promise<DeleteMilestoneFileResult> {
  const supplierId = await resolveSupplierIdForUser(db, input.userId);
  if (!supplierId) return { ok: false, reason: "forbidden" };
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT f.id, f.file_key, f.filename, f.file_hash,
              m.status AS milestone_status,
              c.status AS contract_status, c.supplier_id, c.project_id, c.version_no
         FROM procurement_milestone_files f
         JOIN procurement_contract_milestones m ON m.id = f.milestone_id
         JOIN procurement_contracts c ON c.id = m.contract_id
        WHERE f.id = ? AND f.milestone_id = ? FOR UPDATE`,
      [input.fileId, input.milestoneId],
    );
    const row = (rows as RowDataPacket[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (Number(row.supplier_id) !== supplierId) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    const milestoneStatus = String(row.milestone_status);
    if (
      String(row.contract_status) !== CONTRACT_STATUS.ACCEPTED
      || (milestoneStatus !== "pending" && milestoneStatus !== "rejected")
    ) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    await conn.query(
      "DELETE FROM procurement_milestone_files WHERE id = ? AND milestone_id = ?",
      [input.fileId, input.milestoneId],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'supplier', ?, 'contract_milestone_file_deleted', ?, ?)`,
      [
        Number(row.project_id),
        Number(row.version_no),
        input.userId,
        JSON.stringify({
          milestoneId: input.milestoneId,
          fileId: input.fileId,
          filename: String(row.filename ?? ""),
          fileHash: String(row.file_hash ?? ""),
        }),
        Math.floor(Date.now() / 1000),
      ],
    );
    await conn.commit();
    await deleteProcurementFile(String(row.file_key ?? "")).catch((err: Error) => {
      console.warn("[procurement] 删除履约证据字节失败:", err.message);
    });
    return { ok: true };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

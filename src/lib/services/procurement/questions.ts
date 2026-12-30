/**
 * RFQ 提问与答疑。
 *
 * 供应商在报价截止前提问；采购方在截止前答复。未答复的问题仅提问人和采购方可见，
 * 已回答的问题对所有访问公开详情的人可见；不能通过答复改变采购条件。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { PROJECT_STATUS } from "@/shared/constants/procurement";
import { resolveSupplierIdForUser } from "./responses-shared";
import { notifySupplier } from "./awards";
import { overlayProjectNotice, type ProjectRow } from "./projects";

const QUESTION_MIN = 4;
const QUESTION_MAX = 1000;
const ANSWER_MIN = 4;
const ANSWER_MAX = 2000;

export type AskQuestionResult =
  | { ok: true; id: number; status: "pending"; createdAt: number }
  | { ok: false; reason: "invalid_content" | "not_supplier" | "not_found" | "state_invalid" };

export async function askProjectQuestion(
  db: Pool,
  input: { projectId: number; userId: number; question: string; at?: number },
): Promise<AskQuestionResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const question = String(input.question ?? "").trim();
  if (question.length < QUESTION_MIN || question.length > QUESTION_MAX) {
    return { ok: false, reason: "invalid_content" };
  }
  const supplierId = await resolveSupplierIdForUser(db, input.userId);
  if (!supplierId) return { ok: false, reason: "not_supplier" };

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [projectRows] = await conn.query(
      `SELECT p.id, p.version_no, p.status, p.method, p.notice_pk, p.quote_deadline_at,
              (SELECT c.qa_deadline_at FROM procurement_tender_configs c
                WHERE c.project_id = p.id AND c.version_no = p.version_no
                ORDER BY c.id DESC LIMIT 1) AS qa_deadline_at,
              (SELECT t.status FROM procurement_tenders t
                WHERE t.project_id = p.id ORDER BY t.id DESC LIMIT 1) AS tender_status
         FROM procurement_projects_effective p WHERE p.id = ? FOR UPDATE`,
      [input.projectId],
    );
    const project = (projectRows as RowDataPacket[])[0];
    if (!project) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    await overlayProjectNotice(conn as unknown as Pool, project as unknown as ProjectRow);
    if (
      String(project.status) !== PROJECT_STATUS.PUBLISHED
      || String(project.method) !== "rfq"
      || String(project.tender_status ?? "") !== "published"
      || !project.quote_deadline_at
      || Number(project.quote_deadline_at) <= at
      || (project.qa_deadline_at != null && Number(project.qa_deadline_at) <= at)
    ) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const [ins] = await conn.query(
      `INSERT INTO procurement_questions
         (project_id, version_no, supplier_id, user_id, question, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [input.projectId, Number(project.version_no), supplierId, input.userId, question, at, at],
    );
    const id = Number((ins as { insertId?: number }).insertId ?? 0);
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'supplier', ?, 'question_submitted', ?, ?)`,
      [
        input.projectId,
        Number(project.version_no),
        input.userId,
        JSON.stringify({ questionId: id }),
        at,
      ],
    );
    await conn.commit();
    return { ok: true, id, status: "pending", createdAt: at };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export type AnswerQuestionResult =
  | { ok: true; id: number; status: "answered"; answeredAt: number }
  | {
      ok: false;
      reason:
        | "invalid_content"
        | "attestation_required"
        | "not_found"
        | "forbidden"
        | "state_invalid";
    };

export async function answerProjectQuestion(
  db: Pool,
  input: {
    questionId: number;
    buyerUserId: number;
    answer: string;
    nonSubstantiveAttestation: boolean;
    at?: number;
  },
): Promise<AnswerQuestionResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const answer = String(input.answer ?? "").trim();
  if (answer.length < ANSWER_MIN || answer.length > ANSWER_MAX) {
    return { ok: false, reason: "invalid_content" };
  }
  if (input.nonSubstantiveAttestation !== true) {
    return { ok: false, reason: "attestation_required" };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT q.id, q.project_id, q.version_no, q.supplier_id, q.status AS question_status,
              p.status AS project_status, p.method, p.notice_pk, p.quote_deadline_at,
              p.reference, b.user_id AS buyer_user_id,
              (SELECT t.status FROM procurement_tenders t
                WHERE t.project_id = p.id ORDER BY t.id DESC LIMIT 1) AS tender_status
         FROM procurement_questions q
         JOIN procurement_projects_effective p ON p.id = q.project_id
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE q.id = ? FOR UPDATE`,
      [input.questionId],
    );
    const row = (rows as RowDataPacket[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    await overlayProjectNotice(conn as unknown as Pool, row as unknown as ProjectRow);
    if (Number(row.buyer_user_id) !== input.buyerUserId) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (
      String(row.question_status) !== "pending"
      || String(row.project_status) !== PROJECT_STATUS.PUBLISHED
      || String(row.method) !== "rfq"
      || String(row.tender_status ?? "") !== "published"
      || !row.quote_deadline_at
      || Number(row.quote_deadline_at) <= at
    ) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    await conn.query(
      `UPDATE procurement_questions
          SET status = 'answered', answer = ?, answered_by = ?, answered_at = ?,
              non_substantive_attestation = 1, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [answer, input.buyerUserId, at, at, input.questionId],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'buyer', ?, 'question_answered', ?, ?)`,
      [
        Number(row.project_id),
        Number(row.version_no),
        input.buyerUserId,
        JSON.stringify({ questionId: input.questionId, nonSubstantiveAttestation: true }),
        at,
      ],
    );
    await conn.commit();
    await notifySupplier(db, {
      supplierId: Number(row.supplier_id),
      type: "procurement.question_answered",
      link: `/rfq/${Number(row.project_id)}/quote#qa`,
      projectId: Number(row.project_id),
      payload: {
        reference: String(row.reference ?? ""),
        questionId: input.questionId,
      },
      dedupeKey: `procurement.question_answered:${input.questionId}`,
    });
    return { ok: true, id: input.questionId, status: "answered", answeredAt: at };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

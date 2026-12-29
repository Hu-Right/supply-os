/**
 * RFQ 报价符合性审查（采购方唯一写入口）
 *
 * 符合性通过是进入最低合格价比较的前置条件；不通过必须给出原因并把响应置为 disqualified。
 * 结果、审核清单、审核人与时间落在原响应行，同时写不可变事件。
 */
import type { Pool } from "mysql2/promise";
import { RESPONSE_STATUS, TENDER_STATUS } from "@/shared/constants/procurement";
import { loadLatestTender } from "./responses-shared";

export const RFQ_COMPLIANCE_CHECKLIST_KEYS = [
  "submitted_on_time",
  "complete_items",
  "qualification",
  "delivery",
  "payment_terms",
] as const;

export type ComplianceDecision = "pass" | "fail";

export async function reviewResponseCompliance(
  db: Pool,
  input: {
    projectId: number;
    responseId: number;
    buyerUserId: number;
    decision: ComplianceDecision;
    note?: string | null;
    checklist?: Record<string, unknown> | null;
    at?: number;
  },
): Promise<
  | { ok: true; complianceStatus: "pass" | "fail"; note: string }
  | {
      ok: false;
      reason: "forbidden" | "not_found" | "not_opened" | "state_invalid" | "checklist_required" | "reason_required";
    }
> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const note = String(input.note ?? "").trim();
  if (input.decision === "fail" && note.length < 4) return { ok: false, reason: "reason_required" };
  const checklist = input.checklist && typeof input.checklist === "object" ? input.checklist : null;
  if (input.decision === "pass" && (
    !checklist || RFQ_COMPLIANCE_CHECKLIST_KEYS.some((key) => checklist[key] !== true)
  )) {
    return { ok: false, reason: "checklist_required" };
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [projRows] = await conn.query(
      `SELECT p.id, p.version_no, p.method, p.status
         FROM procurement_projects_effective p
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE p.id = ? AND b.user_id = ? FOR UPDATE`,
      [input.projectId, input.buyerUserId],
    );
    const project = (projRows as Array<{ id: number; version_no: number; method: string; status: string }>)[0];
    if (!project) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (String(project.method) !== "rfq") {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const tender = await loadLatestTender(conn as unknown as Pool, input.projectId);
    if (!tender || tender.status === TENDER_STATUS.PUBLISHED) {
      await conn.rollback();
      return { ok: false, reason: "not_opened" };
    }
    const [respRows] = await conn.query(
      "SELECT * FROM procurement_responses WHERE id = ? AND project_id = ? AND version_no = ? FOR UPDATE",
      [input.responseId, input.projectId, project.version_no],
    );
    const response = (respRows as Array<Record<string, unknown>>)[0];
    if (!response) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (String(response.status) !== RESPONSE_STATUS.SUBMITTED) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    if (input.decision === "pass") {
      await conn.query(
        `UPDATE procurement_responses
            SET compliance_status = 'pass', compliance_note = ?, compliance_checklist = ?,
                compliance_reviewed_by = ?, compliance_reviewed_at = ?, updated_ts = ?
          WHERE id = ?`,
        [note || null, JSON.stringify(checklist), input.buyerUserId, at, at, response.id],
      );
    } else {
      await conn.query(
        `UPDATE procurement_responses
            SET compliance_status = 'fail', compliance_note = ?, compliance_checklist = ?,
                compliance_reviewed_by = ?, compliance_reviewed_at = ?,
                status = 'disqualified', updated_ts = ?
          WHERE id = ?`,
        [note, JSON.stringify(checklist), input.buyerUserId, at, at, response.id],
      );
    }
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, response_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, ?, 'buyer', ?, ?, ?, ?)`,
      [
        input.projectId, response.version_no, response.tender_id, response.id, input.buyerUserId,
        input.decision === "pass" ? "response_compliance_passed" : "response_disqualified",
        JSON.stringify({
          receiptNo: response.receipt_no ?? null,
          receiptHash: response.receipt_hash ?? null,
          decision: input.decision,
          checklist: checklist ?? null,
          note: note || null,
        }),
        at,
      ],
    );
    await conn.commit();
    return { ok: true, complianceStatus: input.decision, note };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

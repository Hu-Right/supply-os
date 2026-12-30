/**
 * RFQ 发布后的补遗 / 更正公告
 *
 * 以事件形式追加不可变版本（amendmentNo / noticeVersion / contentHash），
 * 不修改已提交的 revision 快照；公开详情从 bundle.amendments 读取。
 */
import type { Pool } from "mysql2/promise";
import { PROJECT_STATUS } from "@/shared/constants/procurement";
import { notifySupplier } from "./awards";

export async function publishAddendum(
  db: Pool,
  input: {
    projectId: number;
    buyerUserId: number;
    title: string;
    body: string;
    /** 变更分类：仅允许不改变范围/资格/评标的澄清或文字更正 */
    changeType: "clarification" | "correction" | "major";
    /** 采购方确认本次补遗不改变采购范围、供应商资格和评标办法 */
    nonSubstantiveAttestation: boolean;
    at?: number;
  },
): Promise<
  | { ok: true; amendmentNo: number; noticeVersion: number; contentHash: string }
  | {
      ok: false;
      reason: "forbidden" | "state_invalid" | "invalid_content" | "major_change_requires_republish" | "attestation_required";
    }
> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const title = input.title.trim();
  const body = input.body.trim();
  if (title.length < 2 || title.length > 120 || body.length < 4 || body.length > 4000) {
    return { ok: false, reason: "invalid_content" };
  }
  if (input.changeType === "major") {
    return { ok: false, reason: "major_change_requires_republish" };
  }
  if ((input.changeType !== "clarification" && input.changeType !== "correction") || input.nonSubstantiveAttestation !== true) {
    return { ok: false, reason: "attestation_required" };
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [projRows] = await conn.query(
      `SELECT p.id, p.version_no, p.status, p.reference, p.method, p.notice_pk
         FROM procurement_projects_effective p
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE p.id = ? AND b.user_id = ? FOR UPDATE`,
      [input.projectId, input.buyerUserId],
    );
    const project = (projRows as Array<{
      id: number; version_no: number; status: string; reference: string; method: string; notice_pk: number | null;
    }>)[0];
    if (!project) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (String(project.status) !== PROJECT_STATUS.PUBLISHED || String(project.method) !== "rfq") {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const [tenderRows] = await conn.query(
      "SELECT id, status FROM procurement_tenders WHERE project_id = ? ORDER BY version_no DESC, id DESC LIMIT 1",
      [input.projectId],
    );
    const tender = (tenderRows as Array<{ id: number; status: string }>)[0];
    if (!tender || String(tender.status) !== "published") {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const [revisionRows] = await conn.query(
      "SELECT content_hash FROM procurement_revisions WHERE project_id = ? AND version_no = ? LIMIT 1",
      [input.projectId, Number(project.version_no)],
    );
    const contentHash = String((revisionRows as Array<{ content_hash?: string }>)[0]?.content_hash ?? "");
    if (!contentHash) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const [amendRows] = await conn.query(
      "SELECT COUNT(*) AS n FROM procurement_events WHERE project_id = ? AND kind IN ('deadline_extended','addendum_published')",
      [input.projectId],
    );
    const amendmentNo = Number((amendRows as Array<{ n: number }>)[0]?.n ?? 0) + 1;
    const noticeVersion = 1 + amendmentNo;
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, 'buyer', ?, 'addendum_published', ?, ?)`,
      [
        input.projectId,
        Number(project.version_no),
        Number(tender.id),
        input.buyerUserId,
        JSON.stringify({
          title,
          body,
          amendmentNo,
          noticeVersion,
          contentHash,
          changeType: input.changeType,
          nonSubstantiveAttestation: true,
        }),
        at,
      ],
    );
    await conn.query("UPDATE procurement_projects SET updated_at = ? WHERE id = ?", [at, input.projectId]);
    await conn.commit();

    const [participants] = await db.query(
      `SELECT DISTINCT supplier_id FROM procurement_responses
        WHERE project_id = ? AND version_no = ?
          AND status IN ('submitted','withdrawn','evaluated','disqualified','awarded','not_awarded')`,
      [input.projectId, Number(project.version_no)],
    );
    for (const participant of participants as Array<{ supplier_id: number }>) {
      const noticePk = project.notice_pk == null ? null : Number(project.notice_pk);
      await notifySupplier(db, {
        supplierId: Number(participant.supplier_id),
        type: "procurement.amended",
        link: noticePk ? `/procurement/notice/${noticePk}/detail` : "/procurement",
        projectId: input.projectId,
        payload: {
          reference: String(project.reference),
          title,
          noticeVersion,
        },
        dedupeKey: `procurement.amended:${input.projectId}:${noticeVersion}:supplier:${Number(participant.supplier_id)}`,
      });
    }
    return { ok: true, amendmentNo, noticeVersion, contentHash };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

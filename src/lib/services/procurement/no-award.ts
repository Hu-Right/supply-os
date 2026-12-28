/**
 * RFQ 无合格报价/不授标关闭。
 *
 * 与撤回不同：必须已经开始评审（标讯已开标），且尚未产生任何授标；
 * 关闭后所有有效报价转 not_awarded，通知参与供应商并留下原因。
 */
import type { Pool } from "mysql2/promise";
import { PROJECT_CLOSE_REASON, PROJECT_STATUS, RESPONSE_STATUS, TENDER_STATUS } from "@/shared/constants/procurement";
import { transitionProjectWithin, type TxLike } from "./lifecycle";
import { removeProjection } from "./projection";
import { deleteNoticeDocuments } from "@/lib/services/meilisearch/client";
import { notifySupplier } from "./awards";

export async function closeProjectAsNoAward(
  db: Pool,
  input: { projectId: number; buyerUserId: number; reason: string; at?: number },
): Promise<
  | { ok: true; status: string }
  | { ok: false; reason: "not_found" | "forbidden" | "reason_required" | "not_opened" | "award_exists" | "state_invalid" }
> {
  const reason = input.reason.trim();
  if (reason.length < 4) return { ok: false, reason: "reason_required" };
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  let noticePk: number | null = null;
  let tenderId = 0;
  let versionNo = 0;
  let reference = "";
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT p.id, p.version_no, p.status, p.notice_pk, p.reference
         FROM procurement_projects p
         JOIN procurement_buyers b ON b.id = p.buyer_id AND b.user_id = ?
        WHERE p.id = ? FOR UPDATE`,
      [input.buyerUserId, input.projectId],
    );
    const project = (rows as Array<{
      id: number; version_no: number; status: string; notice_pk: number | null; reference: string;
    }>)[0];
    if (!project) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (String(project.status) !== PROJECT_STATUS.PUBLISHED) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    versionNo = Number(project.version_no);
    noticePk = project.notice_pk == null ? null : Number(project.notice_pk);
    reference = String(project.reference ?? "");
    const [tenders] = await conn.query(
      "SELECT id, status FROM procurement_tenders WHERE project_id = ? ORDER BY version_no DESC, id DESC LIMIT 1 FOR UPDATE",
      [input.projectId],
    );
    const tender = (tenders as Array<{ id: number; status: string }>)[0];
    if (!tender || String(tender.status) !== TENDER_STATUS.CLOSED) {
      await conn.rollback();
      return { ok: false, reason: "not_opened" };
    }
    tenderId = Number(tender.id);
    const [awardRows] = await conn.query(
      `SELECT 1 FROM procurement_awards WHERE project_id = ? AND version_no = ?
       UNION ALL
       SELECT 1 FROM procurement_award_lots WHERE project_id = ? AND version_no = ? LIMIT 1`,
      [input.projectId, versionNo, input.projectId, versionNo],
    );
    if ((awardRows as unknown[]).length > 0) {
      await conn.rollback();
      return { ok: false, reason: "award_exists" };
    }
    const moved = await transitionProjectWithin(conn as unknown as TxLike, {
      projectId: input.projectId,
      to: PROJECT_STATUS.CLOSED,
      actor: "buyer",
      actorId: input.buyerUserId,
      expectVersion: versionNo,
      closeReason: PROJECT_CLOSE_REASON.NO_AWARD,
      reason,
      at,
    });
    if (!moved.ok) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    await conn.query(
      `UPDATE procurement_responses SET status = ?, updated_ts = ?
        WHERE project_id = ? AND version_no = ? AND status IN ('submitted','evaluated')`,
      [RESPONSE_STATUS.NOT_AWARDED, at, input.projectId, versionNo],
    );
    await conn.query("UPDATE procurement_tenders SET status = ? WHERE id = ?", [TENDER_STATUS.CANCELLED, tenderId]);
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, 'buyer', ?, 'closed', ?, ?)`,
      [
        input.projectId, versionNo, tenderId, input.buyerUserId,
        JSON.stringify({ reason, closeReason: PROJECT_CLOSE_REASON.NO_AWARD, noAward: true }),
        at,
      ],
    );
    await removeProjection(conn as unknown as Pool, noticePk);
    if (noticePk != null) {
      await conn.query("UPDATE procurement_projects SET notice_pk = NULL WHERE id = ?", [input.projectId]);
      await conn.query("DELETE FROM platform_notice_guard WHERE notice_id = ?", [noticePk]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  if (noticePk != null) {
    await deleteNoticeDocuments([noticePk]).catch((err: Error) => {
      console.warn("[procurement] 流标关闭后删除搜索索引失败:", err.message);
    });
  }
  const [participants] = await db.query(
    `SELECT DISTINCT supplier_id FROM procurement_responses
      WHERE project_id = ? AND version_no = ? AND status IN ('not_awarded','disqualified')`,
    [input.projectId, versionNo],
  );
  for (const row of participants as Array<{ supplier_id: number }>) {
    await notifySupplier(db, {
      supplierId: Number(row.supplier_id),
      type: "procurement.not_awarded",
      link: "/settings/quotes",
      projectId: input.projectId,
      payload: { reference },
      dedupeKey: `procurement.no_award:${input.projectId}:v${versionNo}:${Number(row.supplier_id)}`,
    });
  }
  return { ok: true, status: PROJECT_STATUS.CLOSED };
}

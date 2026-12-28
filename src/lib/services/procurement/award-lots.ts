/**
 * 按标包定标
 *
 * @module lib/services/procurement/award-lots
 * @description 多标包项目在开标后按包分别授标；同一供应商可中多个包，
 *              受项目 max_award_lots 限制。全部标包都有中标行后项目结案。
 */
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import {
  PROJECT_CLOSE_REASON,
  PROJECT_STATUS,
  RESPONSE_STATUS,
  TENDER_STATUS,
} from "@/shared/constants/procurement";
import { transitionProjectWithin, type TxLike } from "./lifecycle";
import { loadLatestTender } from "./responses-shared";
import { removeProjection } from "./projection";
import { deleteNoticeDocuments } from "@/lib/services/meilisearch/client";
import { notifySupplier } from "./awards";

export interface AwardLotInput {
  lotId: number;
  responseId: number;
}

export interface AwardLotView {
  id: number;
  lotId: number;
  lotNo: string;
  lotTitle: string;
  responseId: number;
  supplierId: number;
  company: string;
  amount: string | null;
  currency: string | null;
  reason: string;
  decidedAt: number;
}

export type AwardLotsResult =
  | { ok: true; awards: AwardLotView[] }
  | {
      ok: false;
      reason:
        | "not_found"
        | "forbidden"
        | "not_opened"
        | "state_invalid"
        | "use_single_award"
        | "incomplete_lots"
        | "duplicate_lot"
        | "response_invalid"
        | "not_lowest"
        | "max_award_lots";
    };

export async function awardLots(
  db: Pool,
  input: { projectId: number; buyerUserId: number; awards: AwardLotInput[]; reason: string; at?: number },
): Promise<AwardLotsResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [projRows] = await conn.query(
      `SELECT p.id, p.version_no, p.status, p.method, p.notice_pk, p.reference,
              p.max_award_lots
         FROM procurement_projects p
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE p.id = ? AND b.user_id = ? FOR UPDATE`,
      [input.projectId, input.buyerUserId],
    );
    const project = (projRows as Array<Record<string, unknown>>)[0];
    if (!project) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (String(project.status) !== PROJECT_STATUS.PUBLISHED) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    if (String(project.method) === "eoi") {
      await conn.rollback();
      return { ok: false, reason: "use_single_award" };
    }

    const tender = await loadLatestTender(db, input.projectId);
    if (!tender) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (tender.status === TENDER_STATUS.PUBLISHED) {
      await conn.rollback();
      return { ok: false, reason: "not_opened" };
    }
    if (tender.status === TENDER_STATUS.AWARDED || tender.status === TENDER_STATUS.CANCELLED) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }

    const [lotRows] = await conn.query(
      "SELECT id, lot_no, title FROM procurement_lots WHERE project_id = ?",
      [input.projectId],
    );
    const lots = (lotRows as Array<{ id: number; lot_no: string; title: string }>).map((l) => ({
      id: Number(l.id),
      lotNo: String(l.lot_no),
      title: String(l.title),
    }));
    if (lots.length === 0) {
      await conn.rollback();
      return { ok: false, reason: "use_single_award" };
    }
    if (input.awards.length !== lots.length) {
      await conn.rollback();
      return { ok: false, reason: "incomplete_lots" };
    }

    const lotById = new Map(lots.map((l) => [l.id, l]));
    const seenLots = new Set<number>();
    const seenResponses = new Map<number, { supplierId: number; currency: string; company: string }>();
    const rows: Array<{
      lotId: number; responseId: number; supplierId: number; company: string; amount: string; currency: string;
    }> = [];

    for (const award of input.awards) {
      const lot = lotById.get(award.lotId);
      if (!lot) {
        await conn.rollback();
        return { ok: false, reason: "not_found" };
      }
      if (seenLots.has(award.lotId)) {
        await conn.rollback();
        return { ok: false, reason: "duplicate_lot" };
      }
      seenLots.add(award.lotId);

      let response = seenResponses.get(award.responseId);
      if (!response) {
        const [respRows] = await conn.query(
          `SELECT r.id, r.supplier_id, r.currency, r.status, r.compliance_status, s.company
             FROM procurement_responses r
             JOIN supplier s ON s.id = r.supplier_id
            WHERE r.id = ? AND r.project_id = ? AND r.version_no = ? FOR UPDATE`,
          [award.responseId, input.projectId, Number(project.version_no)],
        );
        const r = (respRows as Array<Record<string, unknown>>)[0];
        if (
          !r
          || String(r.status) !== RESPONSE_STATUS.SUBMITTED
          || String(r.compliance_status ?? "") !== "pass"
        ) {
          await conn.rollback();
          return { ok: false, reason: "response_invalid" };
        }
        response = { supplierId: Number(r.supplier_id), currency: String(r.currency ?? "CNY"), company: String(r.company ?? "") };
        seenResponses.set(award.responseId, response);
      }

      const [sumRows] = await conn.query(
        `SELECT COALESCE(SUM(unit_price * quantity), 0) AS total
           FROM procurement_response_items
          WHERE response_id = ? AND lot_id = ?`,
        [award.responseId, award.lotId],
      );
      const total = Number((sumRows as Array<{ total: number | string }>)[0]?.total ?? 0);
      const hasOffer = Number.isFinite(total) && total > 0;
      if (!hasOffer) {
        await conn.rollback();
        return { ok: false, reason: "response_invalid" };
      }
      rows.push({
        lotId: award.lotId,
        responseId: award.responseId,
        supplierId: response.supplierId,
        company: response.company,
        amount: total.toFixed(2),
        currency: response.currency,
      });
    }

    // 每个标包都必须选择该包符合性通过报价中总价最低者。
    for (const row of rows) {
      const [lowestRows] = await conn.query(
        `SELECT r.id
           FROM procurement_responses r
           JOIN procurement_response_items ri ON ri.response_id = r.id AND ri.lot_id = ?
          WHERE r.project_id = ? AND r.version_no = ?
            AND r.status = 'submitted' AND r.compliance_status = 'pass'
          GROUP BY r.id, r.submitted_ts
         HAVING COALESCE(SUM(ri.unit_price * ri.quantity), 0) > 0
          ORDER BY COALESCE(SUM(ri.unit_price * ri.quantity), 0) ASC, r.submitted_ts ASC, r.id ASC
          LIMIT 1`,
        [row.lotId, input.projectId, Number(project.version_no)],
      );
      if (Number((lowestRows as Array<{ id: number }>)[0]?.id ?? 0) !== row.responseId) {
        await conn.rollback();
        return { ok: false, reason: "not_lowest" };
      }
    }

    const max = project.max_award_lots == null ? null : Number(project.max_award_lots);
    if (max != null && Number.isFinite(max) && max > 0) {
      const counts = new Map<number, number>();
      for (const row of rows) counts.set(row.supplierId, (counts.get(row.supplierId) ?? 0) + 1);
      if ([...counts.values()].some((n) => n > max)) {
        await conn.rollback();
        return { ok: false, reason: "max_award_lots" };
      }
    }

    const awards: AwardLotView[] = [];
    for (const row of rows) {
      const lot = lotById.get(row.lotId)!;
      const [ins] = await conn.query<ResultSetHeader>(
        `INSERT INTO procurement_award_lots
           (project_id, version_no, tender_id, lot_id, response_id, supplier_id,
            amount, currency, reason, decided_by, created_ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.projectId,
          Number(project.version_no),
          Number(tender.id),
          row.lotId,
          row.responseId,
          row.supplierId,
          row.amount,
          row.currency,
          input.reason,
          input.buyerUserId,
          at,
        ],
      );
      awards.push({
        id: Number(ins.insertId),
        lotId: row.lotId,
        lotNo: lot.lotNo,
        lotTitle: lot.title,
        responseId: row.responseId,
        supplierId: row.supplierId,
        company: row.company,
        amount: row.amount,
        currency: row.currency,
        reason: input.reason,
        decidedAt: at,
      });
    }

    const winnerResponseIds = [...new Set(rows.map((r) => r.responseId))];
    for (const responseId of winnerResponseIds) {
      await conn.query(
        "UPDATE procurement_responses SET status = ?, updated_ts = ? WHERE id = ?",
        [RESPONSE_STATUS.AWARDED, at, responseId],
      );
    }
    const [otherRows] = await conn.query(
      `SELECT id FROM procurement_responses
        WHERE project_id = ? AND version_no = ? AND status = ?`,
      [input.projectId, Number(project.version_no), RESPONSE_STATUS.SUBMITTED],
    );
    for (const row of otherRows as Array<{ id: number }>) {
      await conn.query(
        "UPDATE procurement_responses SET status = ?, updated_ts = ? WHERE id = ?",
        [RESPONSE_STATUS.NOT_AWARDED, at, Number(row.id)],
      );
    }

    await conn.query("UPDATE procurement_tenders SET status = ? WHERE id = ?", [TENDER_STATUS.AWARDED, tender.id]);

    const moved = await transitionProjectWithin(conn as unknown as TxLike, {
      projectId: input.projectId,
      to: PROJECT_STATUS.CLOSED,
      actor: "buyer",
      actorId: input.buyerUserId,
      expectVersion: Number(project.version_no),
      closeReason: PROJECT_CLOSE_REASON.AWARDED,
      at,
    });
    if (!moved.ok) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }

    const noticePk = project.notice_pk == null ? null : Number(project.notice_pk);
    await removeProjection(conn as unknown as Pool, noticePk);
    if (noticePk) {
      await conn.query("UPDATE procurement_projects SET notice_pk = NULL WHERE id = ?", [input.projectId]);
      await conn.query("DELETE FROM platform_notice_guard WHERE notice_id = ?", [noticePk]);
      await deleteNoticeDocuments([noticePk]).catch((err: Error) => {
        console.warn("[procurement] 按包定标后删除搜索索引失败:", err.message);
      });
    }

    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, response_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, NULL, 'buyer', ?, 'awarded', ?, ?)`,
      [
        input.projectId,
        Number(project.version_no),
        Number(tender.id),
        input.buyerUserId,
        JSON.stringify({ awards, reason: input.reason, mode: "by_lot" }),
        at,
      ],
    );

    await conn.commit();

    // 授标结果通知所有有效报价供应商：每个中标标包一条中标通知；未中标且没有中任何标包的供应商一条未中标通知。
    const reference = String(project.reference ?? "");
    for (const award of awards) {
      await notifySupplier(db, {
        supplierId: award.supplierId,
        type: "procurement.awarded",
        link: "/settings/quotes",
        projectId: input.projectId,
        payload: {
          reference,
          amount: award.amount,
          currency: award.currency,
          lotNo: award.lotNo,
          lotTitle: award.lotTitle,
        },
        dedupeKey: `procurement.awarded:${input.projectId}:v${Number(project.version_no)}:s${award.supplierId}:lot${award.lotId}`,
      });
    }
    const [loserRows] = await db.query(
      `SELECT DISTINCT r.supplier_id
         FROM procurement_responses r
        WHERE r.project_id = ? AND r.version_no = ? AND r.status = ?
          AND NOT EXISTS (
            SELECT 1 FROM procurement_award_lots a
             WHERE a.project_id = r.project_id AND a.version_no = r.version_no AND a.supplier_id = r.supplier_id
          )`,
      [input.projectId, Number(project.version_no), RESPONSE_STATUS.NOT_AWARDED],
    );
    for (const row of loserRows as Array<{ supplier_id: number }>) {
      await notifySupplier(db, {
        supplierId: Number(row.supplier_id),
        type: "procurement.not_awarded",
        link: "/settings/quotes",
        projectId: input.projectId,
        payload: { reference },
        dedupeKey: `procurement.not_awarded:${input.projectId}:v${Number(project.version_no)}:${Number(row.supplier_id)}`,
      });
    }
    return { ok: true, awards };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function listAwardLots(db: Pool, projectId: number): Promise<AwardLotView[]> {
  const [rows] = await db.query(
    `SELECT a.id, a.lot_id, l.lot_no, l.title, a.response_id, a.supplier_id,
            s.company, a.amount, a.currency, a.reason, a.created_ts
       FROM procurement_award_lots a
       JOIN procurement_lots l ON l.id = a.lot_id
       JOIN supplier s ON s.id = a.supplier_id
      WHERE a.project_id = ?
      ORDER BY l.lot_no`,
    [projectId],
  );
  return (rows as Array<RowDataPacket & Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    lotId: Number(r.lot_id),
    lotNo: String(r.lot_no),
    lotTitle: String(r.title),
    responseId: Number(r.response_id),
    supplierId: Number(r.supplier_id),
    company: String(r.company),
    amount: r.amount == null ? null : String(r.amount),
    currency: r.currency == null ? null : String(r.currency),
    reason: String(r.reason ?? ""),
    decidedAt: Number(r.created_ts ?? 0),
  }));
}

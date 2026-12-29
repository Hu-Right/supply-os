/**
 * 标讯撤回 / 延期动作
 *
 * @module lib/services/procurement/tender-actions
 * @description 从 tender.ts 拆出：撤回发布、延长报价截止（只许顺延、密封方式不走此入口）。
 */
/**
 * 正式发布（流程第 6/7 步）与撤回/到期
 * @module lib/services/procurement/tender
 *
 * @description 云境核验通过（HMAC 回调）→ 发布：状态 published + bid_notices 投影 +
 *              tender 记录 + rfq_guard 守护登记同事务；发布即匹配（候选生成）事务后
 *              best-effort。发布双闸：当前版本授权书 verified + 采购主体 verified
 *              （全案 F01：未认证主体不得以"已核验真实采购"身份正式发布）。
 *              退回 → need_info（理由≥10 字），项目回到补充态，可改稿重提（版本+1 重签授权）。
 *              撤回（授权书第五条）→ closed/withdrawn + 撤投影 + 守护销账。
 */
import type { Pool } from "mysql2/promise";
export * from "./tender-types";
import type { ExtendDeadlineResult } from "./tender-types";
import {
  PROJECT_STATUS,
  PROJECT_CLOSE_REASON,
} from "@/shared/constants/procurement";
import { transitionProjectWithin, type TxLike } from "./lifecycle";
import { formatShanghaiDate, removeProjection } from "./projection";
import { deleteNoticeDocuments } from "@/lib/services/meilisearch/client";

/**
 * 给采购方账号发站内通知（best-effort）：查收件人 → 写通知，任何失败只 warn。
 * `title` 留空 —— 文案由前端按 type + payload 渲染多语言；空值也避免后端拼中文。
 */

import { notifyBuyer } from "./tender-review";
import { notifySupplier } from "./awards";

export async function withdrawProject(
  db: Pool,
  input: { projectId: number; buyerUserId: number; reason?: string | null; at?: number },
): Promise<
  | { ok: true; status: string }
  | { ok: false; reason: "not_found" | "forbidden" | "not_closable" }
> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT p.id, p.status, p.version_no, p.notice_pk FROM procurement_projects p
        JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE p.id = ? AND b.user_id = ? FOR UPDATE`,
      [input.projectId, input.buyerUserId],
    );
    const row = (rows as Array<{ id: number; status: string; version_no: number; notice_pk: number | null }>)[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }

    const transition = await transitionProjectWithin(conn as unknown as TxLike, {
      projectId: input.projectId,
      to: PROJECT_STATUS.CLOSED,
      actor: "buyer",
      actorId: input.buyerUserId,
      closeReason: PROJECT_CLOSE_REASON.WITHDRAWN,
      reason: input.reason ?? null,
      at,
    });
    if (!transition.ok) {
      await conn.rollback();
      return { ok: false, reason: "not_closable" };
    }

    await removeProjection(conn as unknown as Pool, row.notice_pk == null ? null : Number(row.notice_pk));
    if (row.notice_pk != null) {
      await conn.query("UPDATE procurement_projects SET notice_pk = NULL WHERE id = ?", [input.projectId]);
      // 守护销账：撤回后主行已删除，登记在册会变成对账误报
      await conn.query("DELETE FROM platform_notice_guard WHERE notice_id = ?", [Number(row.notice_pk)]);
    }
    await conn.query(
      "UPDATE procurement_tenders SET status = 'cancelled' WHERE project_id = ? AND status IN ('published','closed')",
      [input.projectId],
    );
    const [revisionRows] = await conn.query(
      "SELECT content_hash FROM procurement_revisions WHERE project_id = ? AND version_no = ? LIMIT 1",
      [input.projectId, Number(row.version_no)],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'buyer', ?, 'withdrawn', ?, ?)`,
      [
        input.projectId,
        Number(row.version_no),
        input.buyerUserId,
        JSON.stringify({
          reason: input.reason == null ? null : String(input.reason).slice(0, 255),
          previousStatus: row.status,
          noticeId: row.notice_pk,
          contentHash: String((revisionRows as Array<{ content_hash?: string }>)[0]?.content_hash ?? ""),
        }),
        at,
      ],
    );

    await conn.commit();
    // 搜索索引不是事务的一部分：提交后再删，避免回滚时索引已丢
    if (row.notice_pk != null) {
      await deleteNoticeDocuments([Number(row.notice_pk)]).catch((err: Error) => {
        console.warn("[procurement] 撤回后删除搜索索引失败（下轮全量同步会清）:", err.message);
      });
    }
    return { ok: true, status: PROJECT_STATUS.CLOSED };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** 延长截止的远期上限（防脏值）：不晚于 now + 365 天 */
const MAX_DEADLINE_HORIZON_SEC = 365 * 86_400;


/**
 * 延长报价截止时间（发布后的采购方自主调整；市场型方式 rfq/eoi 专属）。
 *
 * 业务口径（同业基准 2026-11-28 核实）：
 * - itb/rfp（密封正式型）的延期走招标文件补遗（qa_addendum）通道，不在本入口开放——
 *   密封公平性要求所有潜在投标人获得同等编制时间，正式招标域「提前收口」同业均不提供。
 * - 授权书按「需求编号+版本」绑定（letter_hash 只含 reference/version/主体名/标题），
 *   延期不产生新版本 → 无需重签授权书，已 verified 授权继续有效。
 * - 投影同步只动 bid_notices（deadline/deadline_ts + update_time 顶水位）；
 *   notice_public 的 SSOT 是 build.ts 水位重建，这里不直写。
 * 并发：FOR UPDATE 行锁 + tender UPDATE 带 status='published' 条件（与到期开标器互斥，
 * 开标器先到则本操作得 not_published）；newDeadlineAt 必须晚于当前时刻与现截止（只许顺延）。
 */
export async function extendProjectDeadline(
  db: Pool,
  input: {
    projectId: number;
    buyerUserId: number;
    newDeadlineAt: number;
    reason?: string | null;
    at?: number;
  },
): Promise<ExtendDeadlineResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const newDeadlineAt = Math.floor(Number(input.newDeadlineAt));
  if (!Number.isFinite(newDeadlineAt) || newDeadlineAt <= at || newDeadlineAt > at + MAX_DEADLINE_HORIZON_SEC) {
    return { ok: false, reason: "invalid_deadline" };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT p.id, p.status, p.version_no, p.method, p.notice_pk, p.reference, b.user_id AS buyer_user_id,
              t.id AS tender_id, t.deadline_at AS tender_deadline
         FROM procurement_projects p
         JOIN procurement_buyers b ON b.id = p.buyer_id
         JOIN procurement_tenders t ON t.id = (
           SELECT MAX(t2.id) FROM procurement_tenders t2 WHERE t2.project_id = p.id
         )
        WHERE p.id = ? AND b.user_id = ?
        FOR UPDATE`,
      [input.projectId, input.buyerUserId],
    );
    const row = (rows as Array<{
      id: number;
      status: string;
      version_no: number;
      method: string;
      notice_pk: number | null;
      reference: string;
      buyer_user_id: number | null;
      tender_id: number;
      tender_deadline: number | null;
    }>)[0];
    // 归属并入 not_found（404 掩护，不泄漏项目存在性——与 withdrawProject 同口径）
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (row.status !== PROJECT_STATUS.PUBLISHED) {
      await conn.rollback();
      return { ok: false, reason: "not_published" };
    }
    const method = String(row.method ?? "");
    if (method !== "rfq" && method !== "eoi") {
      await conn.rollback();
      return { ok: false, reason: "method_not_allowed" };
    }
    const oldDeadlineAt = Number(row.tender_deadline ?? 0);
    if (!oldDeadlineAt || oldDeadlineAt <= 0) {
      await conn.rollback();
      return { ok: false, reason: "not_published" };
    }
    if (oldDeadlineAt <= at) {
      await conn.rollback();
      return { ok: false, reason: "invalid_deadline" };
    }
    if (newDeadlineAt <= oldDeadlineAt) {
      await conn.rollback();
      return { ok: false, reason: "invalid_deadline" };
    }

    // status 条件与到期开标器互斥：开标已把 tender 置 closed 时这里 affectedRows=0
    const [upd] = await conn.query(
      "UPDATE procurement_tenders SET deadline_at = ? WHERE id = ? AND status = 'published'",
      [newDeadlineAt, row.tender_id],
    );
    if (Number((upd as { affectedRows?: number }).affectedRows ?? 0) === 0) {
      await conn.rollback();
      return { ok: false, reason: "not_published" };
    }
    await conn.query("UPDATE procurement_projects SET quote_deadline_at = ?, updated_at = ? WHERE id = ?", [
      newDeadlineAt,
      at,
      input.projectId,
    ]);
    // 已提交的报价仍保持密封，但密封期必须跟新截止一致。
    await conn.query(
      `UPDATE procurement_responses SET sealed_until = ?, updated_ts = ?
        WHERE project_id = ? AND version_no = ? AND status IN ('draft','submitted','withdrawn')`,
      [newDeadlineAt, at, input.projectId, Number(row.version_no)],
    );
    // 投影行截止同步：notice 是唯一事实表。
    if (row.notice_pk != null) {
      await conn.query(
        "UPDATE notice SET deadline_at = ?, deadline_state = 1, last_fetched_at = ? WHERE id = ? AND entry_source = 2",
        [newDeadlineAt, at, Number(row.notice_pk)],
      );
      await conn.query(
        "UPDATE notice_time_point SET at = ? WHERE notice_id = ? AND kind = 4",
        [newDeadlineAt, Number(row.notice_pk)],
      );
    }
    const [amendRows] = await conn.query(
      "SELECT COUNT(*) AS n FROM procurement_events WHERE project_id = ? AND kind IN ('deadline_extended','addendum_published')",
      [input.projectId],
    );
    const amendmentNo = Number((amendRows as Array<{ n: number }>)[0]?.n ?? 0) + 1;
    const [revisionRows] = await conn.query(
      "SELECT content_hash FROM procurement_revisions WHERE project_id = ? AND version_no = ? LIMIT 1",
      [input.projectId, Number(row.version_no)],
    );
    const contentHash = String((revisionRows as Array<{ content_hash?: string }>)[0]?.content_hash ?? "");
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, 'buyer', ?, 'deadline_extended', ?, ?)`,
      [
        input.projectId,
        Number(row.version_no),
        row.tender_id,
        input.buyerUserId,
        JSON.stringify({
          oldDeadlineAt,
          newDeadlineAt,
          reason: input.reason == null ? null : String(input.reason).slice(0, 255),
          amendmentNo,
          noticeVersion: 1 + amendmentNo,
          contentHash,
        }),
        at,
      ],
    );

    await conn.commit();

    // 结论落库后再通知（best-effort）：日期串用固定上海时区 ISO 日期，不在后端拼语言文案
    await notifyBuyer(db, Number(row.buyer_user_id ?? 0), {
      type: "procurement.deadline_extended",
      link: `/rfq/${input.projectId}/publish`,
      refId: input.projectId,
      payload: {
        reference: String(row.reference),
        projectId: input.projectId,
        tenderId: Number(row.tender_id),
        oldDeadlineDate: formatShanghaiDate(oldDeadlineAt),
        newDeadlineDate: formatShanghaiDate(newDeadlineAt),
      },
      dedupeKey: `procurement.deadline_extended:${row.tender_id}:${newDeadlineAt}`,
    });

    // 延期影响所有已表达参与意向的供应商，不能只通知采购方。
    const [participants] = await db.query(
      `SELECT DISTINCT supplier_id FROM procurement_responses
        WHERE project_id = ? AND version_no = ?
          AND status IN ('submitted','withdrawn','evaluated','disqualified','awarded','not_awarded')`,
      [input.projectId, Number(row.version_no)],
    );
    for (const participant of participants as Array<{ supplier_id: number }>) {
      await notifySupplier(db, {
        supplierId: Number(participant.supplier_id),
        type: "procurement.deadline_extended",
        link: `/rfq/${input.projectId}/quote`,
        projectId: input.projectId,
        payload: {
          reference: String(row.reference),
          projectId: input.projectId,
          tenderId: Number(row.tender_id),
          oldDeadlineDate: formatShanghaiDate(oldDeadlineAt),
          newDeadlineDate: formatShanghaiDate(newDeadlineAt),
        },
        dedupeKey: `procurement.deadline_extended:${row.tender_id}:${newDeadlineAt}:supplier:${Number(participant.supplier_id)}`,
      });
    }

    return { ok: true, tenderId: Number(row.tender_id), oldDeadlineAt, newDeadlineAt };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

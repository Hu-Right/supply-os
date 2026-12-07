/**
 * 采购需求 · 删除 / 从我的列表移除
 *
 * @module lib/services/procurement/project-removal
 *
 * @description 工作台（/settings/rfq）删除入口的两级口径（2026-12-07 拍板）：
 *  · draft（草稿）→ **物理删除**。草稿从未提交：没有冻结版本、没有核验/授权留痕、
 *    没有公告投影，也没有供应商响应；明细/标包/附件（含 upload_files 字节）/
 *    版本快照/事件一并清空，不留垃圾行。
 *  · closed（已关闭）→ **软隐藏**。只写 removed_ts，核验/定标/授权/对账留痕全部保留，
 *    平台侧仍可追溯；工作台列表按该列过滤。
 *  · 其余状态一律拒绝：need_info/submitted/under_review 已有冻结版本与附件，
 *    published 还牵扯供应商响应与公告投影——正确动作是「撤回」（授权书第五条），不是删除。
 *
 * 无外键依赖：本域从表均以 project_id 逻辑关联，删除顺序按「先子后父」排列，
 * 事务内一次提交，任一步失败整体回滚。
 */
import type { Pool } from "mysql2/promise";
import { PROJECT_STATUS } from "@/shared/constants/procurement";

export interface RemoveProjectInput {
  projectId: number;
  /** 当前登录账号：必须与项目所属采购主体的 user_id 一致 */
  userId: number;
  at?: number;
}

export type RemoveProjectResult =
  | { ok: true; outcome: "deleted" | "hidden" }
  | { ok: false; reason: "not_found" | "forbidden" | "state_invalid" };

/**
 * 草稿物理删除时按 project_id 直删的从表。
 * 顺序：响应子表在前（见 removeDraftRows），其余与父表无外键依赖，按先子后父排。
 */
const PROJECT_SCOPED_TABLES = [
  "procurement_evaluations",
  "procurement_envelope_openings",
  "procurement_awards",
  "procurement_tenders",
  "procurement_tender_configs",
  "procurement_tender_documents",
  "procurement_authorizations",
  "procurement_reviews",
  "procurement_revisions",
  "procurement_events",
  "method_decisions",
  "procurement_attachments",
  "procurement_items",
  "procurement_lots",
  "procurement_responses",
] as const;

/**
 * 删除 / 移除采购项目（仅 owner）。
 *
 * @returns outcome=deleted（草稿已物理删除）| hidden（已关闭项目已从列表移除）
 */
export async function removeProject(db: Pool, input: RemoveProjectInput): Promise<RemoveProjectResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query(
      `SELECT p.id, p.status, b.user_id FROM procurement_projects p
        JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE p.id = ? FOR UPDATE`,
      [input.projectId],
    );
    const row = (rows as Array<{ id: number; status: string; user_id: number }>)[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (Number(row.user_id) !== input.userId) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }

    // 已关闭：只从采购方列表移除，业务留痕原样保留
    if (row.status === PROJECT_STATUS.CLOSED) {
      await conn.query(
        "UPDATE procurement_projects SET removed_ts = ?, updated_at = ? WHERE id = ? AND removed_ts IS NULL",
        [at, at, input.projectId],
      );
      await conn.commit();
      return { ok: true, outcome: "hidden" };
    }

    if (row.status !== PROJECT_STATUS.DRAFT) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }

    await removeDraftRows(conn, input.projectId);
    await conn.commit();
    return { ok: true, outcome: "deleted" };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** 事务内连接（只需 query，便于单测注入假连接） */
type TxConn = {
  query: Pool["query"];
};

/** 草稿物理删除：字节文件 → 响应子表 → 各从表 → 主表 */
async function removeDraftRows(conn: TxConn, projectId: number): Promise<void> {
  // ① 字节入库文件（附件与招标文件都走 upload_files，文件名内嵌项目号，不会与他人共用）
  for (const table of ["procurement_attachments", "procurement_tender_documents"] as const) {
    await conn.query(
      `DELETE u FROM upload_files u
        JOIN ${table} t ON t.file_key = u.filename
       WHERE t.project_id = ?`,
      [projectId],
    );
  }

  // ② 响应及其子表（草稿期理论上没有响应，防御性清理，避免异常数据变孤儿）
  await conn.query(
    `DELETE f FROM procurement_response_files f
       JOIN procurement_responses r ON r.id = f.response_id
      WHERE r.project_id = ?`,
    [projectId],
  );
  await conn.query(
    `DELETE i FROM procurement_response_items i
       JOIN procurement_responses r ON r.id = i.response_id
      WHERE r.project_id = ?`,
    [projectId],
  );

  // ③ 其余按 project_id 直连的从表（含 procurement_responses 本身）
  for (const table of PROJECT_SCOPED_TABLES) {
    await conn.query(`DELETE FROM ${table} WHERE project_id = ?`, [projectId]);
  }

  // ④ 主表
  await conn.query("DELETE FROM procurement_projects WHERE id = ?", [projectId]);
}

/**
 * 采购需求 · 用户侧删除 / 从我的列表移除
 *
 * @module lib/services/procurement/project-removal
 *
 * @description 用户侧删除一律**软删**（写 `removed_ts`，不物理删任何业务行/附件）：
 *  · draft / closed → 只从采购方工作台隐藏，明细、附件、事件、授权、核验、回应、
 *    评审、定标等全部保留；后台管理员仍可在全量项目列表里做硬删除（含完整级联）。
 *  · 其余状态（submitted/under_review/published/need_info 等）仍拒绝：已冻结版本/
 *    已发布的单子应走撤回/关闭，而不是从列表移除。
 *
 * 这样删除口径清晰区分：
 *  - 用户侧 = 软删（removed_ts，仅影响我的列表可见性）；
 *  - 后台管理员 = 硬删（DELETE /api/v1/procurement-review/:id，补齐级联 + 审计）。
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
  | { ok: true; outcome: "hidden" }
  | { ok: false; reason: "not_found" | "forbidden" | "state_invalid" };

/**
 * 删除 / 移除采购项目（仅 owner）。
 *
 * 用户侧只做软隐藏；硬删统一收口到后台管理员入口，不在门户执行。
 *
 * @returns outcome=hidden（项目已从采购方列表移除，历史数据保留）
 */
export async function removeProject(db: Pool, input: RemoveProjectInput): Promise<RemoveProjectResult> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query(
      `SELECT p.id, p.status, b.user_id FROM procurement_projects_effective p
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

    if (row.status !== PROJECT_STATUS.DRAFT && row.status !== PROJECT_STATUS.CLOSED) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }

    // 用户侧软删：只隐藏，不删除任何业务行或上传文件
    await conn.query(
      "UPDATE procurement_projects SET removed_ts = ?, updated_at = ? WHERE id = ? AND removed_ts IS NULL",
      [at, at, input.projectId],
    );
    await conn.commit();
    return { ok: true, outcome: "hidden" };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

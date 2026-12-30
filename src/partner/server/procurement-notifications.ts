import "server-only";
import type { Pool } from "mysql2/promise";

export interface ProcurementNotification {
  type: string;
  link: string;
  refId: number | null;
  payload: Record<string, unknown>;
  dedupeKey: string;
}

/** 写一条站内信；通知是 best-effort，重复键静默视为已发。 */
export async function notifyUser(
  db: Pool,
  userId: number,
  input: ProcurementNotification,
): Promise<void> {
  if (!userId) return;
  try {
    await db.query(
      `INSERT INTO notifications
         (user_id, type, title, body, link, ref_id, payload, dedupe_key)
       VALUES (?, ?, '', NULL, ?, ?, ?, ?)`,
      [
        userId,
        input.type,
        input.link,
        input.refId,
        JSON.stringify(input.payload),
        input.dedupeKey.slice(0, 96),
      ],
    );
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_DUP_ENTRY") {
      console.warn("[procurement] 代理侧通知写入失败:", (err as Error).message);
    }
  }
}

export async function notifySupplier(
  db: Pool,
  supplierId: number,
  input: ProcurementNotification,
): Promise<void> {
  try {
    const [rows] = await db.query(
      "SELECT id FROM users WHERE supplier_id = ? AND supplier_link_status = 'verified' ORDER BY id LIMIT 1",
      [supplierId],
    );
    const userId = Number((rows as Array<{ id: number }>)[0]?.id ?? 0);
    if (userId) await notifyUser(db, userId, input);
  } catch (err) {
    console.warn("[procurement] 代理侧供应商通知失败:", (err as Error).message);
  }
}

export async function notifyProjectBuyer(
  db: Pool,
  projectId: number,
  input: ProcurementNotification,
): Promise<void> {
  try {
    const [rows] = await db.query(
      `SELECT b.user_id
         FROM procurement_projects p
         JOIN procurement_buyers b ON b.id = p.buyer_id
        WHERE p.id = ? LIMIT 1`,
      [projectId],
    );
    const userId = Number((rows as Array<{ user_id: number | null }>)[0]?.user_id ?? 0);
    if (userId) await notifyUser(db, userId, input);
  } catch (err) {
    console.warn("[procurement] 代理侧采购方通知失败:", (err as Error).message);
  }
}

/** 秒 → Asia/Shanghai yyyy-MM-dd；通知 payload 中日期统一用业务时区。 */
export function shanghaiDate(sec: number): string {
  return new Date((sec + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

import "server-only";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

/**
 * 与主站同一份查重契约：v_procurement_active_duplicate_keys。
 * 同一采购主体 + 同一主品目 + 同一报价截止时间，且已有需求仍处于有效流程中。
 */
export interface DuplicateKey {
  buyerId: number;
  ugtCode: string;
  quoteDeadlineAt: number;
  /** 多品类项目没有主品目时的标题回退（同主体、同标题、同截止时间） */
  titleZh?: string;
}

export interface DuplicateRequirement {
  id: number;
  reference: string;
  titleZh: string;
  status: string;
}

interface DuplicateRow extends RowDataPacket {
  project_id: number;
  reference: string;
  title_zh: string;
  status: string;
}

function toDuplicate(row: DuplicateRow | undefined): DuplicateRequirement | null {
  if (!row) return null;
  return {
    id: Number(row.project_id),
    reference: String(row.reference ?? ""),
    titleZh: String(row.title_zh ?? ""),
    status: String(row.status ?? ""),
  };
}

function validKey(key: DuplicateKey): boolean {
  return Boolean(
    key.buyerId > 0
    && (key.ugtCode.trim() || String(key.titleZh ?? "").trim())
    && key.quoteDeadlineAt > 0,
  );
}

export async function findActiveDuplicate(
  conn: PoolConnection,
  key: DuplicateKey,
  excludeProjectId: number,
): Promise<DuplicateRequirement | null> {
  if (!validKey(key)) return null;
  const useUgt = Boolean(key.ugtCode.trim());
  const matchColumn = useUgt ? "ugt_code = UPPER(TRIM(?))" : "title_zh = TRIM(?)";
  const [rows] = await conn.query<DuplicateRow[]>(
    `SELECT project_id, reference, title_zh, status
       FROM v_procurement_active_duplicate_keys
      WHERE buyer_id = ?
        AND ${matchColumn}
        AND deadline_at = ?
        AND project_id <> ?
      ORDER BY FIELD(status, 'published', 'under_review', 'submitted'), project_id
      LIMIT 1
      FOR UPDATE`,
    [key.buyerId, useUgt ? key.ugtCode : String(key.titleZh ?? ""), key.quoteDeadlineAt, excludeProjectId],
  );
  return toDuplicate(rows[0]);
}

export async function findActiveDuplicateById(
  conn: PoolConnection,
  projectId: number,
  key: DuplicateKey,
): Promise<DuplicateRequirement | null> {
  if (!validKey(key) || projectId <= 0) return null;
  const useUgt = Boolean(key.ugtCode.trim());
  const matchColumn = useUgt ? "ugt_code = UPPER(TRIM(?))" : "title_zh = TRIM(?)";
  const [rows] = await conn.query<DuplicateRow[]>(
    `SELECT project_id, reference, title_zh, status
       FROM v_procurement_active_duplicate_keys
      WHERE project_id = ?
        AND buyer_id = ?
        AND ${matchColumn}
        AND deadline_at = ?
      LIMIT 1
      FOR UPDATE`,
    [projectId, key.buyerId, useUgt ? key.ugtCode : String(key.titleZh ?? ""), key.quoteDeadlineAt],
  );
  return toDuplicate(rows[0]);
}

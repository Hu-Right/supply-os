/**
 * 采购需求重复识别。
 *
 * 判定键：同一采购主体（buyer_id）+ 同一主品目（primary_ugt_code）+ 同一报价截止时间。
 * 只把已提交/审核中/已发布且自身未关联到其他需求的 RFQ 当作已有需求；
 * 查询走 v_procurement_active_duplicate_keys，主站和代理子站共用同一份数据库契约。
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

export interface DuplicateKey {
  buyerId: number;
  ugtCode: string;
  quoteDeadlineAt: number;
  /** 多品类项目没有主品目时的标题回退（仍要求同主体、同标题、同截止时间） */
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

function rowToDuplicate(row: DuplicateRow | undefined): DuplicateRequirement | null {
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
    Number.isFinite(key.buyerId)
    && key.buyerId > 0
    && (key.ugtCode.trim() || String(key.titleZh ?? "").trim())
    && Number.isFinite(key.quoteDeadlineAt)
    && key.quoteDeadlineAt > 0,
  );
}

/** 查找同采购主体/主品目/截止时间的有效需求（优先已发布的，其次审核中、已提交）。 */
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
  return rowToDuplicate(rows[0]);
}

/** 校验当前已关联的原需求是否仍有效且仍符合同一重复判定键。 */
export async function findActiveDuplicateById(
  conn: PoolConnection,
  projectId: number,
  key: DuplicateKey,
): Promise<DuplicateRequirement | null> {
  if (!validKey(key) || !Number.isFinite(projectId) || projectId <= 0) return null;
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
  return rowToDuplicate(rows[0]);
}

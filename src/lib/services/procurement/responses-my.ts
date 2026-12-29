/**
 * 供应商「我的报价」列表
 *
 * @module lib/services/procurement/responses-my
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

export interface SupplierResponseRow {
  id: number;
  projectId: number;
  versionNo: number;
  reference: string | null;
  titleZh: string | null;
  titleEn: string | null;
  projectStatus: string;
  status: string;
  currency: string;
  receiptNo: string | null;
  submittedAt: number | null;
  updatedAt: number;
  deadlineAt: number | null;
  total: string;
}

interface RawRow extends RowDataPacket {
  id: number;
  project_id: number;
  version_no: number;
  reference: string | null;
  title_zh: string | null;
  title_en: string | null;
  project_status: string;
  status: string;
  currency: string;
  receipt_no: string | null;
  submitted_ts: number | null;
  updated_ts: number;
  deadline_at: number | null;
  total: string;
}

export async function listSupplierResponses(
  db: Pool,
  userId: number,
): Promise<SupplierResponseRow[]> {
  const [rows] = await db.query(
    `SELECT r.id, r.project_id, r.version_no, r.status, r.currency, r.receipt_no,
            r.submitted_ts, r.updated_ts,
            p.reference,
            COALESCE(NULLIF(n.title_zh, ''), p.title_zh) AS title_zh,
            COALESCE(NULLIF(n.title_en, ''), p.title_en) AS title_en,
            p.status AS project_status,
            t.deadline_at,
            (SELECT COALESCE(SUM(ri.unit_price * ri.quantity), 0)
               FROM procurement_response_items ri
              WHERE ri.response_id = r.id) AS total
       FROM procurement_responses r
       JOIN procurement_projects_effective p ON p.id = r.project_id
       LEFT JOIN notice n ON n.id = p.notice_pk
       LEFT JOIN procurement_tenders t
         ON t.project_id = r.project_id AND t.version_no = r.version_no
      WHERE r.user_id = ?
      ORDER BY r.updated_ts DESC
      LIMIT 100`,
    [userId],
  );
  return (rows as RawRow[]).map((r) => ({
    id: Number(r.id),
    projectId: Number(r.project_id),
    versionNo: Number(r.version_no),
    reference: r.reference,
    titleZh: r.title_zh,
    titleEn: r.title_en,
    projectStatus: String(r.project_status),
    status: String(r.status),
    currency: String(r.currency || "CNY"),
    receiptNo: r.receipt_no,
    submittedAt: r.submitted_ts == null ? null : Number(r.submitted_ts),
    updatedAt: Number(r.updated_ts),
    deadlineAt: r.deadline_at == null ? null : Number(r.deadline_at),
    total: String(r.total ?? "0"),
  }));
}

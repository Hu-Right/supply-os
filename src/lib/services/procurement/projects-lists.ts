/**
 * 采购项目的列表查询（我的 / 公开广场）
 *
 * @module lib/services/procurement/projects-lists
 * @description 从 projects.ts 拆出：工作台列表与公开广场（分页 + 过滤），只读。
 */
import type { Pool } from "mysql2/promise";
import type { ProjectRow } from "./projects-types";

const NOTICE_LIST_COLS = `
  n.title_orig AS notice_title_orig, n.title_zh AS notice_title_zh, n.title_en AS notice_title_en,
  n.content_orig AS notice_content_orig, n.content_zh AS notice_content_zh,
  n.deadline_at AS notice_deadline_at, n.incoterm AS notice_incoterm,
  n.payment_terms AS notice_payment_terms`;

function withNoticeListFields(row: unknown): ProjectRow {
  const r = row as Record<string, unknown>;
  const title = String(r.notice_title_zh ?? "").trim() || String(r.notice_title_orig ?? "").trim();
  const content = String(r.notice_content_zh ?? "").trim() || String(r.notice_content_orig ?? "").trim();
  return {
    ...r,
    title_zh: title || r.title_zh,
    title_en: r.notice_title_en ?? r.title_en,
    background: content || r.background,
    quote_deadline_at: r.notice_deadline_at ?? r.quote_deadline_at,
    incoterm: r.notice_incoterm ?? r.incoterm,
    payment_terms: r.notice_payment_terms ?? r.payment_terms,
  } as ProjectRow;
}

export async function listMine(
  db: Pool,
  userId: number,
  opts: { status?: string; page?: number; pageSize?: number } = {},
): Promise<{ items: ProjectRow[]; total: number }> {
  const page = Math.max(1, Number(opts.page ?? 1));
  const pageSize = Math.min(50, Math.max(1, Number(opts.pageSize ?? 20)));
  // 已关闭且被采购方「从列表移除」的项目不再出现（removed_ts 只是列表可见性，
  // 详情/核验/对账仍按 id 可追溯）
  const conds = ["b.user_id = ?", "p.removed_ts IS NULL"];
  const params: unknown[] = [userId];
  if (opts.status) {
    conds.push("p.status = ?");
    params.push(opts.status);
  }
  const where = conds.join(" AND ");
  const [countRes] = await db.query(
    `SELECT COUNT(*) AS total FROM procurement_projects_effective p JOIN procurement_buyers b ON b.id = p.buyer_id WHERE ${where}`,
    params,
  );
  const total = Number((countRes as Array<{ total: number }>)[0]?.total ?? 0);
  const [rows] = await db.query(
    `SELECT p.*, ${NOTICE_LIST_COLS}
       FROM procurement_projects_effective p
       JOIN procurement_buyers b ON b.id = p.buyer_id
       LEFT JOIN notice n ON n.id = p.notice_pk
      WHERE ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return { items: (rows as unknown[]).map(withNoticeListFields), total };
}

/** 公开广场：仅 published，按发布时间倒序；UGT 一级前缀过滤可选 */
export async function listPlaza(
  db: Pool,
  opts: { categoryL1?: string; keyword?: string; page?: number; pageSize?: number } = {},
): Promise<{ items: ProjectRow[]; total: number }> {
  const page = Math.max(1, Number(opts.page ?? 1));
  const pageSize = Math.min(50, Math.max(1, Number(opts.pageSize ?? 20)));
  const conds = ["p.status = 'published'"];
  const params: unknown[] = [];
  if (opts.categoryL1 && /^UGT-\d{2}$/.test(opts.categoryL1)) {
    conds.push("p.primary_ugt_code LIKE ?");
    params.push(`${opts.categoryL1}%`);
  }
  if (opts.keyword && String(opts.keyword).trim()) {
    conds.push(`(COALESCE(NULLIF(n.title_zh, ''), NULLIF(n.title_orig, ''), p.title_zh) LIKE ?
      OR COALESCE(NULLIF(n.title_en, ''), p.title_en) LIKE ?
      OR COALESCE(NULLIF(n.content_zh, ''), NULLIF(n.content_orig, ''), p.background) LIKE ?)`);
    const kw = `%${String(opts.keyword).trim()}%`;
    params.push(kw, kw, kw);
  }
  const where = conds.join(" AND ");
  const [countRes] = await db.query(
    `SELECT COUNT(*) AS total FROM procurement_projects_effective p
       LEFT JOIN notice n ON n.id = p.notice_pk
      WHERE ${where}`,
    params,
  );
  const total = Number((countRes as Array<{ total: number }>)[0]?.total ?? 0);
  const [rows] = await db.query(
    `SELECT p.*, b.status AS buyer_status, ${NOTICE_LIST_COLS}
       FROM procurement_projects_effective p
      LEFT JOIN procurement_buyers b ON b.id = p.buyer_id
      LEFT JOIN notice n ON n.id = p.notice_pk
      WHERE ${where}
      ORDER BY p.published_at DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return { items: (rows as unknown[]).map(withNoticeListFields), total };
}

/**
 * 采购项目的列表查询（我的 / 公开广场）
 *
 * @module lib/services/procurement/projects-lists
 * @description 从 projects.ts 拆出：工作台列表与公开广场（分页 + 过滤），只读。
 */
import type { Pool } from "mysql2/promise";
import type { ProjectRow } from "./projects-types";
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
    `SELECT COUNT(*) AS total FROM procurement_projects p JOIN procurement_buyers b ON b.id = p.buyer_id WHERE ${where}`,
    params,
  );
  const total = Number((countRes as Array<{ total: number }>)[0]?.total ?? 0);
  const [rows] = await db.query(
    `SELECT p.* FROM procurement_projects p JOIN procurement_buyers b ON b.id = p.buyer_id
      WHERE ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return { items: rows as ProjectRow[], total };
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
    conds.push("(p.title_zh LIKE ? OR p.title_en LIKE ? OR p.background LIKE ?)");
    const kw = `%${String(opts.keyword).trim()}%`;
    params.push(kw, kw, kw);
  }
  const where = conds.join(" AND ");
  const [countRes] = await db.query(
    `SELECT COUNT(*) AS total FROM procurement_projects p WHERE ${where}`,
    params,
  );
  const total = Number((countRes as Array<{ total: number }>)[0]?.total ?? 0);
  const [rows] = await db.query(
    `SELECT p.*, b.status AS buyer_status FROM procurement_projects p
      LEFT JOIN procurement_buyers b ON b.id = p.buyer_id
      WHERE ${where}
      ORDER BY p.published_at DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return { items: rows as ProjectRow[], total };
}

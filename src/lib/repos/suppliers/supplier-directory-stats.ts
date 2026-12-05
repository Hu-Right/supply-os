/**
 * 供应商统计（数字墙 / 首页口径）
 *
 * @module lib/repos/suppliers/supplier-directory-stats
 * @description 从 supplier-directory.repo.ts 拆出：四个计数合并为一次条件聚合、
 *              总数与已审核数。仓储类方法保持对外签名不变。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

export interface SupplierStats {
  /** 库内供应商总数（全部审核状态，排除测试记录） */
  total: number;
  searchable: number;
  verified: number;
  commodityMatched: number;
}

export async function getSupplierStats(pool: Pool): Promise<SupplierStats> {
  // 四个计数合并为 1 条条件聚合；commodityMatched 是跨表 DISTINCT，
  // 写成非相关标量子查询（只求值一次），避免 JOIN 放大主表计数。
  const [rows] = await pool.query(
    `SELECT
       COUNT(*) AS total,
       SUM(s.info_review_status = 'reviewed') AS searchable,
       SUM(s.info_review_status = 'reviewed') AS verified,
       (SELECT COUNT(DISTINCT u.supplier_id)
          FROM supplier_backbone_interests u
          JOIN supplier s2 ON s2.id = u.supplier_id
         WHERE s2.info_review_status = 'reviewed' AND s2.company <> '测试') AS commodityMatched
     FROM supplier s
     WHERE s.company <> '测试'`,
  );
  const r = (rows as RowDataPacket[])[0] ?? {};
  const n = (v: unknown): number => {
    const parsed = Number(v ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    total: n(r.total),
    searchable: n(r.searchable),
    verified: n(r.verified),
    commodityMatched: n(r.commodityMatched),
  };
}

/** 库内供应商总数（全部审核状态，排除测试记录） */
export async function countAllSuppliers(pool: Pool): Promise<number> {
  const [rows] = await pool.query(
    "SELECT COUNT(*) as total FROM supplier WHERE company <> '测试'",
  );
  return Number((rows as RowDataPacket[])[0]?.total ?? 0);
}

/** 已通过后台审核的供应商总数 */
export async function countApprovedSuppliers(pool: Pool): Promise<number> {
  const [rows] = await pool.query(
    "SELECT COUNT(*) as total FROM supplier WHERE info_review_status = 'reviewed' AND company <> '测试'",
  );
  return Number((rows as RowDataPacket[])[0]?.total ?? 0);
}

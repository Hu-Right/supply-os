/**
 * 供应商响应 / 比价的共享层（回执、行读取、访问判定、标讯读取）
 *
 * @module lib/services/procurement/responses-shared
 * @description 从 responses.ts 拆出：供应商侧与采购方侧共用的读取/回执辅助。
 */
/**
 * 采购需求 · 供应商响应（RFQ P0）
 *
 * @module lib/services/procurement/responses
 *
 * @description 供应商侧唯一写入口：草稿 → 提交（密封 + 回执）→ 截止前撤回。一家一版一条，
 *              唯一键 `(project_id, version_no, supplier_id)`；撤回后可重新提交同一行。
 *              密封口径：提交后内容除本人外不可见，采购方在开标前只能拿到份数
 *              （见 listResponsesForBuyer），开标由 opening.ts 的定时任务完成。
 */
import { createHash } from "node:crypto";
import type { Pool } from "mysql2/promise";
import {
} from "@/shared/constants/procurement";
export * from "./responses-types";
import type {
  ResponseFileRow,
  ResponseItemRow,
  ResponseRow,
  SupplierTenderRow,
} from "./responses-types";


export const SHANGHAI_OFFSET_SEC = 8 * 3600;


/** users.supplier_id + supplier_link_status='verified' → supplier.id */
export async function resolveSupplierIdForUser(db: Pool, userId: number): Promise<number | null> {
  const [rows] = await db.query(
    "SELECT supplier_id FROM users WHERE id = ? AND supplier_link_status = 'verified' AND supplier_id IS NOT NULL LIMIT 1",
    [userId],
  );
  const id = Number((rows as Array<{ supplier_id: number | null }>)[0]?.supplier_id ?? 0);
  return id > 0 ? id : null;
}

/** 项目当前有效标讯（同项目可能有历史版本标讯，取最新一条） */
export async function loadLatestTender(db: Pool, projectId: number): Promise<SupplierTenderRow | null> {
  const [rows] = await db.query(
    `SELECT id, project_id, version_no, tender_no, publish_mode, sealed, award_method,
            status, published_at, deadline_at, opened_ts
       FROM procurement_tenders
      WHERE project_id = ?
      ORDER BY id DESC
      LIMIT 1`,
    [projectId],
  );
  return ((rows as SupplierTenderRow[])[0] ?? null) || null;
}

export function hasPassed(deadline: number | null, at: number): boolean {
  return deadline != null && deadline > 0 && deadline <= at;
}

/** 时间秒 → 上海时区年份（回执编号与项目编号口径一致） */
export function shanghaiYear(at: number): number {
  return new Date((at + SHANGHAI_OFFSET_SEC) * 1000).getUTCFullYear();
}

/** 回执哈希：项目/版本/标讯/供应商 + 明细哈希 + 附件哈希 + 提交时间 */
export function computeReceiptHash(input: {
  projectId: number;
  versionNo: number;
  tenderId: number;
  supplierId: number;
  items: Array<{
    item_id: number | null;
    lot_id: number | null;
    seq: number;
    unit_price: string | null;
    quantity: string | null;
    lead_time_days: number | null;
  }>;
  files: Array<{ file_hash: string }>;
  submittedAt: number;
  /** 新增的完整报价快照（整单商务字段等）；不传时保持旧回执哈希口径不变。 */
  extra?: unknown;
}): string {
  const items = [...input.items]
    .sort((a, b) => a.seq - b.seq || Number(a.item_id ?? 0) - Number(b.item_id ?? 0))
    .map((it) => [it.item_id, it.lot_id, it.seq, it.unit_price, it.quantity, it.lead_time_days]);
  const itemsHash = createHash("sha256").update(JSON.stringify(items), "utf8").digest("hex");
  const filesHash = createHash("sha256")
    .update(JSON.stringify(input.files.map((f) => f.file_hash).sort()), "utf8")
    .digest("hex");
  const base = `OSRP|${input.projectId}|${input.versionNo}|${input.tenderId}|${input.supplierId}|${itemsHash}|${filesHash}|${input.submittedAt}`;
  return createHash("sha256")
    .update(input.extra === undefined ? base : `${base}|${JSON.stringify(input.extra)}`, "utf8")
    .digest("hex");
}

export function formatReceiptNo(id: number, at: number): string {
  return `OSRP-${shanghaiYear(at)}-${String(id).padStart(6, "0")}`;
}

export async function loadResponseRow(conn: Pool, responseId: number): Promise<ResponseRow | null> {
  const [rows] = await conn.query("SELECT * FROM procurement_responses WHERE id = ? LIMIT 1", [responseId]);
  return ((rows as ResponseRow[])[0] ?? null) || null;
}

export async function loadItems(db: Pool, responseId: number): Promise<ResponseItemRow[]> {
  const [rows] = await db.query(
    `SELECT id, response_id, item_id, lot_id, seq, unit_price, quantity, uom,
            lead_time_days, moq, brand_model, compliance, remark
       FROM procurement_response_items
      WHERE response_id = ?
      ORDER BY seq, id`,
    [responseId],
  );
  return rows as ResponseItemRow[];
}

export async function loadFiles(db: Pool, responseId: number): Promise<ResponseFileRow[]> {
  const [rows] = await db.query(
    `SELECT id, response_id, envelope, doc_kind, file_key, file_name, file_hash, file_size, created_ts
       FROM procurement_response_files
      WHERE response_id = ?
      ORDER BY id`,
    [responseId],
  );
  return rows as ResponseFileRow[];
}

/** 归属：本人提交，或同一供应商主体的其他账号 */
export async function canAccess(db: Pool, row: ResponseRow, userId: number): Promise<boolean> {
  if (Number(row.user_id) === Number(userId)) return true;
  const supplierId = await resolveSupplierIdForUser(db, userId);
  return supplierId != null && Number(row.supplier_id) === supplierId;
}


export function sumTotal(items: ResponseItemRow[]): string {
  let total = 0;
  for (const it of items) {
    const price = Number(it.unit_price);
    const qty = Number(it.quantity);
    if (Number.isFinite(price) && Number.isFinite(qty)) total += price * qty;
  }
  return total.toFixed(2);
}

/**
 * 创建或取回本人草稿。
 * 已提交 → 原样返回（前端据此显示回执）；已撤回 → 返回原行，改稿后重新提交。
 */

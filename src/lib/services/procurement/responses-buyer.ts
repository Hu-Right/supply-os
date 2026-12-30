/**
 * 采购方侧响应：列表摘要与比价矩阵
 *
 * @module lib/services/procurement/responses-buyer
 * @description 从 responses.ts 拆出：密封期只回份数、开标后回摘要；比价矩阵仅开标后可读。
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
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  TENDER_STATUS,
} from "@/shared/constants/procurement";
export * from "./responses-types";
import type {
  BuyerResponseSummary,
  CompareItemOffer,
  CompareMatrix,
  ResponseResult,
} from "./responses-types";

import { loadLatestTender } from "./responses-shared";
import { isSupplierTypeDeclaration } from "@/shared/constants/procurement-supplier-type";

export async function listResponsesForBuyer(
  db: Pool,
  input: { projectId: number; buyerUserId: number; at?: number },
): Promise<ResponseResult<BuyerResponseSummary>> {
  const [ownRows] = await db.query(
    `SELECT p.id, p.version_no FROM procurement_projects_effective p
       JOIN procurement_buyers b ON b.id = p.buyer_id
      WHERE p.id = ? AND b.user_id = ? LIMIT 1`,
    [input.projectId, input.buyerUserId],
  );
  const project = (ownRows as Array<{ id: number; version_no: number }>)[0];
  if (!project) return { ok: false, reason: "forbidden" };

  const tender = await loadLatestTender(db, input.projectId);
  if (!tender) return { ok: false, reason: "not_found" };

  const opened = tender.status !== TENDER_STATUS.PUBLISHED || tender.opened_ts != null;
  if (!opened) {
    const [cntRows] = await db.query(
      "SELECT COUNT(*) AS c FROM procurement_responses WHERE project_id = ? AND version_no = ? AND status = 'submitted'",
      [input.projectId, project.version_no],
    );
    return { ok: true, opened: false, count: Number((cntRows as Array<{ c: number }>)[0]?.c ?? 0), items: [] };
  }

  const [rows] = await db.query(
    `SELECT r.id, r.supplier_id, r.status, r.currency, r.submitted_ts,
            r.supplier_type_declaration, s.company,
            r.incoterm, r.incoterm_place, r.validity_days, r.lead_time_days,
            r.tax_included, r.remark,
            r.compliance_status, r.compliance_note,
            (SELECT COALESCE(SUM(ri.unit_price * ri.quantity), 0)
               FROM procurement_response_items ri WHERE ri.response_id = r.id) AS total
       FROM procurement_responses r
       JOIN supplier s ON s.id = r.supplier_id
      WHERE r.project_id = ? AND r.version_no = ? AND r.status IN ('submitted','evaluated','disqualified')
      ORDER BY r.submitted_ts, r.id`,
    [input.projectId, project.version_no],
  );
  // RFP（综合评分）双信封：商务封未开封的响应不得露出价格（§7.3 防「先看价再打技术分」）
  const comprehensive = String(tender.award_method) === "comprehensive";
  const finOpenedIds = new Set<number>();
  if (comprehensive) {
    const [finRows] = await db.query(
      "SELECT response_id FROM procurement_envelope_openings WHERE project_id = ? AND envelope = 'financial'",
      [input.projectId],
    );
    for (const r of finRows as Array<{ response_id: number }>) finOpenedIds.add(Number(r.response_id));
  }
  const responseIds = (rows as Array<{ id: number }>).map((r) => Number(r.id));
  const filesByResponse = new Map<number, Array<{ fileName: string; fileUrl: string }>>();
  if (responseIds.length > 0) {
    const [fileRows] = await db.query(
      `SELECT response_id, file_name, file_key
         FROM procurement_response_files
        WHERE response_id IN (?)
        ORDER BY id`,
      [responseIds],
    );
    for (const f of fileRows as Array<{ response_id: number; file_name: string; file_key: string }>) {
      const key = Number(f.response_id);
      const list = filesByResponse.get(key) ?? [];
      list.push({
        fileName: String(f.file_name ?? ""),
        fileUrl: `/api/procurement/response-files/${encodeURIComponent(String(f.file_key))}`,
      });
      filesByResponse.set(key, list);
    }
  }
  return {
    ok: true,
    opened: true,
    count: (rows as RowDataPacket[]).length,
    items: (rows as Array<Record<string, unknown>>).map((r) => {
      const responseId = Number(r.id);
      const priceVisible = !comprehensive || finOpenedIds.has(responseId);
      return {
        responseId,
        supplierId: Number(r.supplier_id),
        company: String(r.company ?? ""),
        status: String(r.status),
        total: priceVisible && r.total != null ? Number(r.total).toFixed(2) : null,
        currency: r.currency == null ? null : String(r.currency),
        submittedAt: r.submitted_ts == null ? null : Number(r.submitted_ts),
        supplierTypeDeclaration: isSupplierTypeDeclaration(r.supplier_type_declaration)
          ? r.supplier_type_declaration
          : null,
        complianceStatus: String(r.compliance_status ?? "pending"),
        complianceNote: r.compliance_note == null ? null : String(r.compliance_note),
        incoterm: r.incoterm == null ? null : String(r.incoterm),
        incotermPlace: r.incoterm_place == null ? null : String(r.incoterm_place),
        validityDays: r.validity_days == null ? null : Number(r.validity_days),
        leadTimeDays: r.lead_time_days == null ? null : Number(r.lead_time_days),
        taxIncluded: Number(r.tax_included) === 1,
        remark: r.remark == null ? null : String(r.remark),
        files: filesByResponse.get(responseId) ?? [],
      };
    }),
  };
}


/** 比价矩阵：仅开标后可读；按项目明细顺序展开，给出每家每行报价与总价 */
export async function compareResponses(
  db: Pool,
  input: { projectId: number; buyerUserId: number },
): Promise<ResponseResult<CompareMatrix>> {
  const list = await listResponsesForBuyer(db, input);
  if (!list.ok) return list;
  if (!list.opened) return { ok: false, reason: "tender_not_open" };

  const tender = await loadLatestTender(db, input.projectId);
  if (!tender) return { ok: false, reason: "not_found" };

  const [itemRows] = await db.query(
    `SELECT id, lot_id, name_zh, name_en, spec, quantity, qty_unit, line_no
       FROM procurement_items WHERE project_id = ? ORDER BY lot_id, line_no, id`,
    [input.projectId],
  );
  const items = itemRows as Array<{
    id: number;
    lot_id: number | null;
    name_zh: string;
    name_en: string | null;
    spec: string | null;
    quantity: string | null;
    qty_unit: string | null;
    line_no: number;
  }>;

  const responseIds = list.items.map((r) => r.responseId);
  // RFP 双信封：商务封未开封的响应在矩阵中隐藏单价（行交期/品牌可看，价格不可看）
  const comprehensive = String(tender.award_method) === "comprehensive";
  const finOpenedIds = new Set<number>();
  if (comprehensive && responseIds.length > 0) {
    const [finRows] = await db.query(
      "SELECT response_id FROM procurement_envelope_openings WHERE project_id = ? AND envelope = 'financial'",
      [input.projectId],
    );
    for (const r of finRows as Array<{ response_id: number }>) finOpenedIds.add(Number(r.response_id));
  }
  const offersByItem = new Map<string, CompareItemOffer[]>();
  if (responseIds.length > 0) {
    const [offerRows] = await db.query(
      `SELECT ri.item_id, ri.lot_id, ri.unit_price, ri.lead_time_days, ri.brand_model, ri.remark,
              r.id AS response_id, r.supplier_id, s.company
         FROM procurement_response_items ri
         JOIN procurement_responses r ON r.id = ri.response_id
         JOIN supplier s ON s.id = r.supplier_id
        WHERE ri.response_id IN (?)
        ORDER BY r.id`,
      [responseIds],
    );
    for (const row of offerRows as Array<Record<string, unknown>>) {
      const key = `${row.item_id == null ? "" : Number(row.item_id)}|${row.lot_id == null ? "" : Number(row.lot_id)}`;
      const listForItem = offersByItem.get(key) ?? [];
      const priceVisible = !comprehensive || finOpenedIds.has(Number(row.response_id));
      listForItem.push({
        supplierId: Number(row.supplier_id),
        company: String(row.company ?? ""),
        unitPrice: priceVisible && row.unit_price != null ? String(row.unit_price) : null,
        leadTimeDays: row.lead_time_days == null ? null : Number(row.lead_time_days),
        brandModel: row.brand_model == null ? null : String(row.brand_model),
        remark: row.remark == null ? null : String(row.remark),
      });
      offersByItem.set(key, listForItem);
    }
  }

  return {
    ok: true,
    tender: {
      id: Number(tender.id),
      deadlineAt: tender.deadline_at == null ? null : Number(tender.deadline_at),
      openedAt: tender.opened_ts == null ? null : Number(tender.opened_ts),
      awardMethod: String(tender.award_method),
      sealed: Number(tender.sealed) === 1,
    },
    items: items.map((it) => ({
      itemId: Number(it.id),
      lotId: it.lot_id == null ? null : Number(it.lot_id),
      name: String(it.name_zh || it.name_en || ""),
      spec: it.spec,
      quantity: it.quantity == null ? null : String(it.quantity),
      unit: it.qty_unit,
      offers: offersByItem.get(`${Number(it.id)}|${it.lot_id == null ? "" : Number(it.lot_id)}`) ?? [],
    })),
  totals: list.items.map((r) => ({
    responseId: r.responseId,
    supplierId: r.supplierId,
    company: r.company,
    total: r.total,
    currency: r.currency,
    complianceStatus: r.complianceStatus,
  })),
  };
}

/** 响应附件：上传字节入库（与需求附件同一 upload_files 表，文件名 attach_ 前缀可被既有下载路由识别） */

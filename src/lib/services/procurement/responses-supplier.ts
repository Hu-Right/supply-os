/**
 * 供应商侧响应：草稿 → 提交（密封+回执）→ 撤回、附件
 *
 * @module lib/services/procurement/responses-supplier
 * @description 从 responses.ts 拆出：供应商侧唯一写入口与附件管理。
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
import type { Pool, ResultSetHeader } from "mysql2/promise";
import {
  PROCUREMENT_METHOD,
  PROCUREMENT_METHOD_AVAILABLE,
  RESPONSE_ENVELOPE,
  RESPONSE_STATUS,
  RESPONSE_TRANSITIONS,
  TENDER_STATUS,
} from "@/shared/constants/procurement";
import { parseCertRequirements } from "@/shared/constants/procurement-cert-requirements";
import {
  isSupplierTypeDeclaration,
  supplierTypeSatisfies,
} from "@/shared/constants/procurement-supplier-type";
import { overlayProjectNotice, type ProjectRow } from "./projects";
export * from "./responses-types";
import type {
  ResponseDetail,
  ResponseFileRow,
  ResponsePatch,
  ResponseResult,
  ResponseRow,
  SubmitResult,
} from "./responses-types";

import {
  computeReceiptHash,
  formatReceiptNo,
  hasPassed,
  loadFiles,
  loadItems,
  loadLatestTender,
  loadResponseRow,
  resolveSupplierIdForUser,
  sumTotal,
  canAccess,
} from "./responses-shared";

export async function createOrGetDraft(
  db: Pool,
  input: { projectId: number; userId: number; at?: number },
): Promise<ResponseResult<ResponseDetail>> {
  const at = input.at ?? Math.floor(Date.now() / 1000);

  // 先判需求存在与状态，再判供应商绑定：未知项目一律 404，不因账号是否绑定而变
  const [pRows] = await db.query(
    "SELECT id, status, method, version_no FROM procurement_projects_effective WHERE id = ? LIMIT 1",
    [input.projectId],
  );
  const project = (pRows as Array<{ id: number; status: string; method: string; version_no: number }>)[0];
  if (!project) return { ok: false, reason: "not_found" };
  if (project.status !== "published") return { ok: false, reason: "project_not_published" };
  // 方式开放闸：仅当前开放方式可响应（P1a = rfq/eoi）；EOI 意向征集无报价行（§7.1 管线矩阵）
  const method = String(project.method ?? "");
  if (!PROCUREMENT_METHOD_AVAILABLE.includes(method)) return { ok: false, reason: "state_invalid" };

  const supplierId = await resolveSupplierIdForUser(db, input.userId);
  if (!supplierId) return { ok: false, reason: "forbidden" };

  const tender = await loadLatestTender(db, input.projectId);
  if (!tender) return { ok: false, reason: "not_found" };
  if (tender.status !== TENDER_STATUS.PUBLISHED) return { ok: false, reason: "closed" };
  if (hasPassed(tender.deadline_at, at)) return { ok: false, reason: "closed" };

  const [existing] = await db.query(
    "SELECT * FROM procurement_responses WHERE project_id = ? AND version_no = ? AND supplier_id = ? LIMIT 1",
    [input.projectId, project.version_no, supplierId],
  );
  let row: ResponseRow | null = (existing as ResponseRow[])[0] ?? null;
  if (row === null) {
    const [ins] = await db.query<ResultSetHeader>(
      `INSERT INTO procurement_responses
         (project_id, version_no, tender_id, supplier_id, user_id, method, status,
          currency, sealed_until, created_ts, updated_ts)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', 'CNY', ?, ?, ?)`,
      [input.projectId, project.version_no, tender.id, supplierId, input.userId, method, tender.deadline_at ?? 0, at, at],
    );
    const created = await loadResponseRow(db, Number(ins.insertId));
    if (!created) return { ok: false, reason: "not_found" };
    row = created;
  }

  const items = await loadItems(db, row.id);
  const files = await loadFiles(db, row.id);
  return { ok: true, response: row, items, files, total: sumTotal(items), currency: row.currency };
}

/** 读本人响应（含明细与附件） */
export async function getResponseDetail(
  db: Pool,
  input: { responseId: number; userId: number },
): Promise<ResponseResult<ResponseDetail>> {
  const row = await loadResponseRow(db, input.responseId);
  if (!row) return { ok: false, reason: "not_found" };
  if (!(await canAccess(db, row, input.userId))) return { ok: false, reason: "forbidden" };
  const items = await loadItems(db, row.id);
  const files = await loadFiles(db, row.id);
  return { ok: true, response: row, items, files, total: sumTotal(items), currency: row.currency };
}


/** 改稿：只允许 draft；截止已过或标讯已关闭一律拒绝 */
export async function updateDraft(
  db: Pool,
  input: { responseId: number; userId: number; patch: ResponsePatch; at?: number },
): Promise<ResponseResult<ResponseDetail>> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT * FROM procurement_responses WHERE id = ? FOR UPDATE", [input.responseId]);
    const row = (rows as ResponseRow[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (!(await canAccess(db, row, input.userId))) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (![
      RESPONSE_STATUS.DRAFT,
      RESPONSE_STATUS.SUBMITTED,
      RESPONSE_STATUS.WITHDRAWN,
    ].includes(row.status as never)) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const tender = await loadLatestTender(db, row.project_id);
    if (!tender || tender.status !== TENDER_STATUS.PUBLISHED || hasPassed(tender.deadline_at, at)) {
      await conn.rollback();
      return { ok: false, reason: "closed" };
    }

    const p = input.patch;
    if (p.supplierTypeDeclaration != null && !isSupplierTypeDeclaration(p.supplierTypeDeclaration)) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const reopening = row.status !== RESPONSE_STATUS.DRAFT;
    if (reopening) {
      // 截止前修改已提交/已撤回的报价：旧提交仍保留在 response_submitted 事件快照中，
      // 这里只记录“重新编辑”动作，随后把当前响应指针回到 draft；再次提交会生成新回执。
      await conn.query(
        `INSERT INTO procurement_events
           (project_id, version_no, tender_id, response_id, actor_type, actor_id, kind, payload, created_ts)
         VALUES (?, ?, ?, ?, 'supplier', ?, 'response_revised', ?, ?)`,
        [
          row.project_id, row.version_no, row.tender_id, row.id, input.userId,
          JSON.stringify({
            fromStatus: row.status,
            previousReceiptNo: row.receipt_no ?? null,
            previousReceiptHash: row.receipt_hash ?? null,
          }),
          at,
        ],
      );
      await conn.query(
        `UPDATE procurement_responses
            SET status = 'draft', receipt_no = NULL, receipt_hash = NULL,
                submitted_ts = NULL, withdrawn_ts = NULL, updated_ts = ?
          WHERE id = ?`,
        [at, row.id],
      );
    }
    await conn.query(
      `UPDATE procurement_responses
          SET currency = COALESCE(?, currency),
              incoterm = ?,
              incoterm_place = ?,
              validity_days = ?,
              lead_time_days = ?,
              tax_included = COALESCE(?, tax_included),
              remark = ?,
              supplier_type_declaration = ?,
              updated_ts = ?
        WHERE id = ?`,
      [
        p.currency ?? null,
        p.incoterm ?? null,
        p.incotermPlace ?? null,
        p.validityDays ?? null,
        p.leadTimeDays ?? null,
        p.taxIncluded == null ? null : p.taxIncluded ? 1 : 0,
        p.remark ?? null,
        p.supplierTypeDeclaration ?? null,
        at,
        row.id,
      ],
    );

    if (p.items || String(row.method) === PROCUREMENT_METHOD.EOI) {
      // EOI 意向响应不携带报价行：无论传不传 items 一律清空（§7.1 管线矩阵）
      await conn.query("DELETE FROM procurement_response_items WHERE response_id = ?", [row.id]);
      // EOI 意向响应无报价行：items 恒为空（传了也丢弃）
      const items = String(row.method) === PROCUREMENT_METHOD.EOI ? [] : (p.items?.slice(0, 200) ?? []);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        await conn.query(
          `INSERT INTO procurement_response_items
             (response_id, item_id, lot_id, seq, unit_price, quantity, uom, lead_time_days,
              moq, brand_model, compliance, remark, created_ts, updated_ts)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.id,
            it.itemId ?? null,
            it.lotId ?? null,
            i,
            it.unitPrice == null ? null : String(it.unitPrice),
            it.quantity == null ? null : String(it.quantity),
            it.uom ?? null,
            it.leadTimeDays ?? null,
            it.moq == null ? null : String(it.moq),
            it.brandModel ?? null,
            it.compliance == null ? null : JSON.stringify(it.compliance),
            it.remark ?? null,
            at,
            at,
          ],
        );
      }
    }

    await conn.commit();
    const items = await loadItems(db, row.id);
    const files = await loadFiles(db, row.id);
    const fresh = (await loadResponseRow(db, row.id))!;
    return { ok: true, response: fresh, items, files, total: sumTotal(items), currency: fresh.currency };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}


/**
 * 强制认证自检：用供应商能力档案中的 certification_tags 与采购方的字典 code 求交集。
 * 采购方自输入的 custom 项无法机判，留给开标后的资格审查清单。
 */
export async function getMandatoryCertShortfall(
  db: Pick<Pool, "query">,
  projectId: number,
  supplierId: number,
  at: number,
): Promise<string[]> {
  const [projectRows] = await db.query(
    "SELECT cert_requirements FROM procurement_projects_effective WHERE id = ? LIMIT 1",
    [projectId],
  );
  const required = parseCertRequirements(
    (projectRows as Array<{ cert_requirements?: unknown }>)[0]?.cert_requirements,
  ).filter((item) => item.mandatory && item.code.trim());
  if (required.length === 0) return [];

  const [supplierRows] = await db.query(
    "SELECT certification_tags, certification_meta FROM supplier WHERE id = ? LIMIT 1",
    [supplierId],
  );
  const supplier = (supplierRows as Array<{
    certification_tags?: unknown;
    certification_meta?: unknown;
  }>)[0];
  let tags: unknown = supplier?.certification_tags;
  if (typeof tags === "string") {
    try {
      tags = JSON.parse(tags) as unknown;
    } catch {
      tags = [];
    }
  }
  let meta: unknown = supplier?.certification_meta;
  if (typeof meta === "string") {
    try {
      meta = JSON.parse(meta) as unknown;
    } catch {
      meta = {};
    }
  }
  const metaByCode = new Map(
    (meta && typeof meta === "object" && !Array.isArray(meta) ? Object.entries(meta) : [])
      .map(([code, value]) => [code.toUpperCase(), value as {
        noExpiry?: unknown;
        validUntil?: unknown;
      }]),
  );
  const today = new Date((at + 8 * 3600) * 1000).toISOString().slice(0, 10);
  const owned = new Set(
    (Array.isArray(tags) ? tags : [])
      .map((tag) => String(tag).trim().toUpperCase())
      .filter((code) => {
        const expiry = metaByCode.get(code);
        if (!expiry || expiry.noExpiry === true) return true;
        const validUntil = typeof expiry.validUntil === "string" ? expiry.validUntil.trim().slice(0, 10) : "";
        // validUntil 为空表示旧数据有效期未知，不因未知而拦截。
        return !validUntil || validUntil >= today;
      }),
  );
  return [
    ...new Set(
      required
        .filter((item) => !owned.has(item.code.trim().toUpperCase()))
        .map((item) => item.name || item.code),
    ),
  ];
}

/**
 * 提交（密封）：生成回执并锁定内容。重复提交幂等——已提交时原样返回首次回执。
 * 校验：草稿或已撤回、标讯仍开放、未过截止、强制认证具备、至少一条带单价的明细。
 */
export async function submitResponse(
  db: Pool,
  input: { responseId: number; userId: number; clientIp?: string | null; userAgent?: string | null; at?: number },
): Promise<ResponseResult<SubmitResult>> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT * FROM procurement_responses WHERE id = ? FOR UPDATE", [input.responseId]);
    const row = (rows as ResponseRow[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (!(await canAccess(db, row, input.userId))) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    if (row.status === RESPONSE_STATUS.SUBMITTED && row.receipt_no && row.receipt_hash) {
      await conn.rollback();
      return {
        ok: true,
        responseId: row.id,
        status: row.status,
        receiptNo: row.receipt_no,
        receiptHash: row.receipt_hash,
        submittedAt: Number(row.submitted_ts ?? at),
        duplicate: true,
      };
    }
    const allowed = RESPONSE_TRANSITIONS[String(row.status)] ?? [];
    if (!allowed.includes(RESPONSE_STATUS.SUBMITTED)) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }

    const tender = await loadLatestTender(db, row.project_id);
    if (!tender || tender.status !== TENDER_STATUS.PUBLISHED || hasPassed(tender.deadline_at, at)) {
      await conn.rollback();
      return { ok: false, reason: "closed" };
    }
    const [projectRuleRows] = await conn.query(
      "SELECT supplier_type FROM procurement_projects_effective WHERE id = ? LIMIT 1",
      [row.project_id],
    );
    const supplierTypeRule = String(
      (projectRuleRows as Array<{ supplier_type?: unknown }>)[0]?.supplier_type ?? "any",
    );
    if (!supplierTypeSatisfies(supplierTypeRule, row.supplier_type_declaration)) {
      await conn.rollback();
      return { ok: false, reason: "supplier_type_required" };
    }
    const required = await getMandatoryCertShortfall(
      conn,
      Number(row.project_id),
      Number(row.supplier_id),
      at,
    );
    if (required.length > 0) {
      await conn.rollback();
      return {
        ok: false,
        reason: "certification_missing",
        missingCertNames: required,
      };
    }

    const items = await loadItems(db, row.id);
    const files = await loadFiles(db, row.id);
    if (String(row.method) === PROCUREMENT_METHOD.EOI) {
      // EOI 意向征集：不携带报价行；意向说明或资质文件至少其一（§7.1 管线矩阵）
      if (!String(row.remark ?? "").trim() && files.length === 0) {
        await conn.rollback();
        return { ok: false, reason: "eoi_content_required" };
      }
    } else if (String(row.method) === PROCUREMENT_METHOD.RFP) {
      // RFP 双信封（§7.1/§7.3）：结构化报价行 + 技术标与商务标文件各 ≥1；
      // 商务文件密封进 financial 信封，技术达标前采购方不可见价格
      if (items.length === 0 || !items.some((it) => it.unit_price != null && Number(it.unit_price) > 0)) {
        await conn.rollback();
        return { ok: false, reason: "no_items" };
      }
      const hasTech = files.some((f) => f.envelope === RESPONSE_ENVELOPE.TECHNICAL);
      const hasFin = files.some((f) => f.envelope === RESPONSE_ENVELOPE.FINANCIAL);
      if (!hasTech || !hasFin) {
        await conn.rollback();
        return { ok: false, reason: "rfp_envelope_required" };
      }
    } else if (String(row.method) === PROCUREMENT_METHOD.ITB) {
      // ITB 正式招标（§7.1）：投标文件（technical 信封 ≥1，对 9 件套逐项响应）+ 报价表（报价行）；
      // 全密封截标开封，无商务分信封（评标=资格/技术合格后最低评审价）
      if (items.length === 0 || !items.some((it) => it.unit_price != null && Number(it.unit_price) > 0)) {
        await conn.rollback();
        return { ok: false, reason: "no_items" };
      }
      if (!files.some((f) => f.envelope === RESPONSE_ENVELOPE.TECHNICAL)) {
        await conn.rollback();
        return { ok: false, reason: "rfp_envelope_required" };
      }
    } else if (items.length === 0 || !items.some((it) => it.unit_price != null && Number(it.unit_price) > 0)) {
      await conn.rollback();
      return { ok: false, reason: "no_items" };
    }
    if (String(row.method) === PROCUREMENT_METHOD.RFQ) {
      // RFQ v0.1：整单有效期、交期、含税口径必填；比较的是含税总价。
      if (
        Number(row.validity_days ?? 0) <= 0
        || Number(row.lead_time_days ?? 0) <= 0
        || Number(row.tax_included) !== 1
      ) {
        await conn.rollback();
        return { ok: false, reason: "rfq_terms_required" };
      }
      // 每一行已报的明细必须有正数单价、正数数量和单位，禁止用占位行参与最低价比较。
      if (items.some((it) => (
        !(Number(it.unit_price) > 0)
        || !(Number(it.quantity) > 0)
        || !String(it.uom ?? "").trim()
      ))) {
        await conn.rollback();
        return { ok: false, reason: "rfq_items_incomplete" };
      }
      const [projectRows] = await conn.query(
        "SELECT budget_currency, max_price_amount FROM procurement_projects_effective WHERE id = ? LIMIT 1",
        [row.project_id],
      );
      const projectRule = (projectRows as Array<{ budget_currency?: string; max_price_amount?: unknown }>)[0];
      const budgetCurrency = String(projectRule?.budget_currency ?? "").trim();
      if (budgetCurrency && String(row.currency).trim().toUpperCase() !== budgetCurrency.toUpperCase()) {
        await conn.rollback();
        return { ok: false, reason: "currency_mismatch" };
      }
      const maxPrice = projectRule?.max_price_amount == null ? null : Number(projectRule.max_price_amount);
      if (maxPrice != null && Number.isFinite(maxPrice) && maxPrice > 0 && Number(sumTotal(items)) > maxPrice) {
        await conn.rollback();
        return { ok: false, reason: "above_max_price" };
      }
    }
    const [countRows] = await conn.query(
      "SELECT COUNT(*) AS n FROM procurement_events WHERE response_id = ? AND kind = 'response_submitted'",
      [row.id],
    );
    const revisionNo = Number((countRows as Array<{ n: number }>)[0]?.n ?? 0) + 1;
    const baseReceiptNo = formatReceiptNo(Number(row.id), at);
    const receiptNo = revisionNo === 1 ? baseReceiptNo : `${baseReceiptNo}-R${revisionNo}`;
    const receiptHash = computeReceiptHash({
      projectId: Number(row.project_id),
      versionNo: Number(row.version_no),
      tenderId: Number(row.tender_id),
      supplierId: Number(row.supplier_id),
      items,
      files,
      submittedAt: at,
      extra: {
        currency: row.currency,
        incoterm: row.incoterm,
        incotermPlace: row.incoterm_place,
        validityDays: row.validity_days,
        leadTimeDays: row.lead_time_days,
        taxIncluded: Number(row.tax_included) === 1,
        remark: row.remark,
        supplierTypeDeclaration: row.supplier_type_declaration,
        items,
        files,
      },
    });
    await conn.query(
      `UPDATE procurement_responses
          SET status = 'submitted', submitted_ts = ?, receipt_no = ?, receipt_hash = ?,
              sealed_until = COALESCE(?, sealed_until), client_ip = ?, user_agent = ?, updated_ts = ?
        WHERE id = ?`,
      [at, receiptNo, receiptHash, tender.deadline_at, input.clientIp ?? null, input.userAgent ?? null, at, row.id],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, response_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, ?, 'supplier', ?, 'response_submitted', ?, ?)`,
      [
        row.project_id,
        row.version_no,
        row.tender_id,
        row.id,
        input.userId,
        JSON.stringify({
          receiptNo,
          receiptHash,
          revisionNo,
          itemCount: items.length,
          fileCount: files.length,
          snapshot: {
            header: {
              currency: row.currency,
              incoterm: row.incoterm,
              incotermPlace: row.incoterm_place,
              validityDays: row.validity_days,
              leadTimeDays: row.lead_time_days,
              taxIncluded: Number(row.tax_included) === 1,
              remark: row.remark,
              supplierTypeDeclaration: row.supplier_type_declaration,
            },
            items,
            files,
          },
        }),
        at,
      ],
    );
    await conn.commit();

    // 通知采购方（best-effort，失败不影响已提交事实）
    try {
      const [buyerRows] = await db.query(
        `SELECT b.user_id, p.reference
           FROM procurement_projects_effective p JOIN procurement_buyers b ON b.id = p.buyer_id
          WHERE p.id = ? LIMIT 1`,
        [row.project_id],
      );
      const buyer = (buyerRows as Array<{ user_id: number | null; reference: string }>)[0];
      if (buyer?.user_id) {
        const { pushNotificationSafe } = await import("@/lib/services/notifications");
        await pushNotificationSafe(db, {
          userId: Number(buyer.user_id),
          type: "procurement.response_received",
          title: "",
          link: `/rfq/${row.project_id}/publish`,
          refId: Number(row.project_id),
          payload: { reference: buyer.reference, projectId: Number(row.project_id), responseId: Number(row.id) },
          dedupeKey: `procurement.response:${row.project_id}:v${row.version_no}:${row.id}`,
        });
      }
    } catch (err) {
      console.warn("[procurement] 收到响应通知写入失败:", (err as Error).message);
    }

    return {
      ok: true,
      responseId: Number(row.id),
      status: RESPONSE_STATUS.SUBMITTED,
      receiptNo,
      receiptHash,
      submittedAt: at,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** 截止前撤回（保留行，可重新提交） */
export async function withdrawResponse(
  db: Pool,
  input: { responseId: number; userId: number; reason?: string | null; at?: number },
): Promise<ResponseResult<{ status: string }>> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT * FROM procurement_responses WHERE id = ? FOR UPDATE", [input.responseId]);
    const row = (rows as ResponseRow[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (!(await canAccess(db, row, input.userId))) {
      await conn.rollback();
      return { ok: false, reason: "forbidden" };
    }
    const allowed = RESPONSE_TRANSITIONS[String(row.status)] ?? [];
    if (!allowed.includes(RESPONSE_STATUS.WITHDRAWN)) {
      await conn.rollback();
      return { ok: false, reason: "state_invalid" };
    }
    const tender = await loadLatestTender(db, row.project_id);
    if (!tender || hasPassed(tender.deadline_at, at)) {
      await conn.rollback();
      return { ok: false, reason: "closed" };
    }
    await conn.query(
      "UPDATE procurement_responses SET status = 'withdrawn', withdrawn_ts = ?, updated_ts = ? WHERE id = ?",
      [at, at, row.id],
    );
    const [withdrawCountRows] = await conn.query(
      "SELECT COUNT(*) AS n FROM procurement_events WHERE response_id = ? AND kind = 'response_submitted'",
      [row.id],
    );
    const withdrawRevisionNo = Number((withdrawCountRows as Array<{ n: number }>)[0]?.n ?? 0);
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, response_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, ?, 'supplier', ?, 'response_withdrawn', ?, ?)`,
      [
        row.project_id, row.version_no, row.tender_id, row.id, input.userId,
        JSON.stringify({
          reason: input.reason ?? null,
          revisionNo: withdrawRevisionNo,
          receiptNo: row.receipt_no ?? null,
          receiptHash: row.receipt_hash ?? null,
        }),
        at,
      ],
    );
    await conn.commit();
    return { ok: true, status: RESPONSE_STATUS.WITHDRAWN };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}


/**
 * 采购方视角的响应列表。
 * 密封期只回份数（不泄露供应商名）；开标后回明细摘要。
 */

export async function addResponseFile(
  db: Pool,
  input: {
    responseId: number;
    userId: number;
    fileName: string;
    contentType: string;
    buffer: Buffer;
    envelope?: string;
    docKind?: string;
    at?: number;
  },
): Promise<{ ok: true; file: ResponseFileRow } | { ok: false; reason: "not_found" | "forbidden" | "closed" | "state_invalid" | "bad_type" | "too_large" }> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const row = await loadResponseRow(db, input.responseId);
  if (!row) return { ok: false, reason: "not_found" };
  if (!(await canAccess(db, row, input.userId))) return { ok: false, reason: "forbidden" };
  if (row.status !== RESPONSE_STATUS.DRAFT) return { ok: false, reason: "state_invalid" };
  const tender = await loadLatestTender(db, row.project_id);
  if (!tender || tender.status !== TENDER_STATUS.PUBLISHED || hasPassed(tender.deadline_at, at)) {
    return { ok: false, reason: "closed" };
  }
  if (input.buffer.length > 20 * 1024 * 1024) return { ok: false, reason: "too_large" };

  const ext = EXT_BY_CONTENT_TYPE[input.contentType];
  if (!ext) return { ok: false, reason: "bad_type" };

  const fileKey = `attach_${row.project_id}_resp${row.id}u${input.userId}_${at}.${ext}`;
  const { saveProcurementFile } = await import("@/lib/services/file-upload");
  await saveProcurementFile({ filename: fileKey, buffer: input.buffer, contentType: input.contentType, uploadedBy: input.userId });

  const hash = createHash("sha256").update(input.buffer).digest("hex");
  const [ins] = await db.query<ResultSetHeader>(
    `INSERT INTO procurement_response_files
       (response_id, envelope, doc_kind, file_key, file_name, file_hash, file_size, created_ts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      String(input.envelope ?? "technical").slice(0, 16),
      String(input.docKind ?? "attachment").slice(0, 32),
      fileKey,
      input.fileName.slice(0, 255),
      hash,
      input.buffer.length,
      at,
    ],
  );
  const [rows] = await db.query(
    `SELECT id, response_id, envelope, doc_kind, file_key, file_name, file_hash, file_size, created_ts
       FROM procurement_response_files WHERE id = ? LIMIT 1`,
    [Number(ins.insertId)],
  );
  return { ok: true, file: (rows as ResponseFileRow[])[0] };
}

/** 删除响应附件（仅草稿期） */
export async function deleteResponseFile(
  db: Pool,
  input: { responseId: number; fileId: number; userId: number },
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "forbidden" | "state_invalid" }> {
  const row = await loadResponseRow(db, input.responseId);
  if (!row) return { ok: false, reason: "not_found" };
  if (!(await canAccess(db, row, input.userId))) return { ok: false, reason: "forbidden" };
  if (row.status !== RESPONSE_STATUS.DRAFT) return { ok: false, reason: "state_invalid" };
  const [res] = await db.query<ResultSetHeader>(
    "DELETE FROM procurement_response_files WHERE id = ? AND response_id = ?",
    [input.fileId, row.id],
  );
  if (Number(res.affectedRows ?? 0) === 0) return { ok: false, reason: "not_found" };
  return { ok: true };
}

/** 扩展名白名单（与需求附件保持一致） */
const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/zip": "zip",
};

/** 项目对某个登录用户是否已开标（前端决定是否展示比价入口） */
export async function isTenderOpened(db: Pool, projectId: number): Promise<boolean> {
  const tender = await loadLatestTender(db, projectId);
  return !!tender && (tender.status !== TENDER_STATUS.PUBLISHED || tender.opened_ts != null);
}

/** 供定标/到期任务复用：项目行（含 method） */
export async function loadProjectRow(db: Pool, projectId: number): Promise<ProjectRow | null> {
  const [rows] = await db.query("SELECT * FROM procurement_projects_effective WHERE id = ? LIMIT 1", [projectId]);
  return overlayProjectNotice(db, ((rows as ProjectRow[])[0] ?? null) || null);
}

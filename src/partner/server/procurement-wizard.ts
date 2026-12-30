import "server-only";
import crypto from "node:crypto";
import type { Pool, ResultSetHeader } from "mysql2/promise";
import { getPool } from "./db";
import { getSessionAccount } from "./auth";
import {
  parseCertRequirements,
  serializeCertRequirements,
} from "@/partner/shared/constants/procurement-cert-requirements";
import {
  parseGuarantees,
  serializeGuarantees,
} from "@/partner/shared/constants/guarantees";
import { recommendMethodV2 } from "@/partner/shared/utils/procurement-method";
import { backboneNodeLevel } from "@/partner/shared/constants/commodity-code";
import {
  findActiveDuplicate,
  findActiveDuplicateById,
} from "./procurement-duplicates";
import { runWizardAutoReview } from "./procurement-auto-review";
import {
  buildPublicDescription,
  createPlatformNoticeDraft,
  syncProjectNoticeDraft,
  upsertProjection,
  type ProjectRow,
} from "./procurement-projection";
import {
  notifySupplier,
  notifyUser,
  shanghaiDate,
} from "./procurement-notifications";

/**
 * 国家行业代理发布：主站 RFQ 向导（已在子站原样复制）的数据库兼容层。
 * 所有写操作都按 partner_session -> partner_account_id 校验归属；项目仍写同一张
 * procurement_projects，source_type='partner_agent'，审核投影由 intelligence-daily 负责。
 */

export class WizardError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "WIZARD_ERROR",
  ) {
    super(message);
    this.name = "WizardError";
  }
}

type DbRow = Record<string, unknown>;

export interface WizardBoard {
  id: string;
  name: string;
  countryCode: string;
  countryName: string;
  industryCode: string | null;
}

export interface WizardAccount {
  id: number;
  name: string;
  org: string;
  email: string;
}

export interface WizardBuyer {
  id: number;
  orgName: string;
  buyerRole: string;
  countryCode: string;
  email: string;
  phone: string;
  authorizationId: number | null;
  authorizationMode: "self" | "delegated";
}

const s = (v: unknown): string => (v == null ? "" : String(v));
const n = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));
const json = (v: unknown): unknown => {
  if (v == null) return null;
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
const splitList = (v: unknown): string[] => s(v).split(",").map((x) => x.trim()).filter(Boolean);

export async function getWizardAccount(): Promise<WizardAccount | null> {
  const account = await getSessionAccount();
  if (!account) return null;
  const [rows] = await getPool().query(
    "SELECT id, name, org, email FROM partner_accounts WHERE id = ? AND status = 'active' LIMIT 1",
    [account.id],
  );
  const row = (rows as DbRow[])[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    name: s(row.name),
    org: s(row.org),
    email: s(row.email),
  };
}

/** 当前账号有效且已审核的发布板块 */
export async function getWizardBoard(accountId: number, boardId: string): Promise<WizardBoard | null> {
  const [rows] = await getPool().query(
    `SELECT b.id, b.name, b.country_code, b.country_name, b.industry_code
       FROM demand_boards b
       JOIN demand_board_grants g ON g.board_id = b.id AND g.account_id = ? AND g.status = 'active'
      WHERE b.id = ? AND b.status = 'active'
      LIMIT 1`,
    [accountId, boardId],
  );
  const row = (rows as DbRow[])[0];
  if (!row) return null;
  return {
    id: s(row.id),
    name: s(row.name),
    countryCode: s(row.country_code),
    countryName: s(row.country_name),
    industryCode: row.industry_code == null ? null : s(row.industry_code),
  };
}

/**
 * 国家行业代理的采购主体必须是主站已认证的 procurement_buyers：
 * - 同一主站账号本人发布：按自助发布处理，无需委托授权；
 * - 不同账号代理发布：必须有一份有效、未撤销、在有效期内的
 *   partner_procurement_authorizations 记录，且代理本身已取得该板块。
 */
export async function getVerifiedBuyerForAgent(
  accountId: number,
  boardId: string,
  requestedBuyerId?: number | null,
): Promise<WizardBuyer | null> {
  const now = Math.floor(Date.now() / 1000);
  const selfRows = await getPool().query(
    `SELECT b.id, b.org_name, b.buyer_role, b.country_code, b.official_email, b.official_phone
       FROM partner_accounts a
       JOIN procurement_buyers b ON b.user_id = a.main_user_id AND b.status = 'verified'
      WHERE a.id = ? AND a.status = 'active' AND (? IS NULL OR b.id = ?)
      LIMIT 1`,
    [accountId, requestedBuyerId ?? null, requestedBuyerId ?? null],
  );
  let row = (selfRows[0] as DbRow[])[0];
  let mode: "self" | "delegated" = "self";
  let authorizationId: number | null = null;
  if (!row && requestedBuyerId == null) {
    const [delegatedRows] = await getPool().query(
      `SELECT b.id, b.org_name, b.buyer_role, b.country_code, b.official_email, b.official_phone, z.id AS authorization_id
         FROM partner_accounts a
         JOIN partner_procurement_authorizations z
           ON z.partner_account_id = a.id AND z.status = 'active'
          AND z.valid_from <= ? AND z.valid_until >= ?
          AND (z.board_id IS NULL OR z.board_id = ?)
         JOIN procurement_buyers b ON b.id = z.buyer_id AND b.status = 'verified'
        WHERE a.id = ? AND a.status = 'active'
        ORDER BY z.id ASC LIMIT 1`,
      [now, now, boardId, accountId],
    );
    row = (delegatedRows as DbRow[])[0];
    if (row) {
      mode = "delegated";
      authorizationId = Number(row.authorization_id);
    }
  }
  if (!row && requestedBuyerId != null) {
    const [delegatedRows] = await getPool().query(
      `SELECT b.id, b.org_name, b.buyer_role, b.country_code, b.official_email, b.official_phone, z.id AS authorization_id
         FROM partner_accounts a
         JOIN partner_procurement_authorizations z
           ON z.partner_account_id = a.id AND z.buyer_id = ? AND z.status = 'active'
          AND z.valid_from <= ? AND z.valid_until >= ?
          AND (z.board_id IS NULL OR z.board_id = ?)
         JOIN procurement_buyers b ON b.id = z.buyer_id AND b.status = 'verified'
        WHERE a.id = ? AND a.status = 'active'
        ORDER BY z.id ASC LIMIT 1`,
      [requestedBuyerId, now, now, boardId, accountId],
    );
    row = (delegatedRows as DbRow[])[0];
    if (row) {
      mode = "delegated";
      authorizationId = Number(row.authorization_id);
    }
  }
  if (!row) return null;
  return {
    id: Number(row.id),
    orgName: s(row.org_name),
    buyerRole: s(row.buyer_role) || "end_buyer",
    countryCode: s(row.country_code),
    email: s(row.official_email),
    phone: s(row.official_phone),
    authorizationId,
    authorizationMode: mode,
  };
}

export async function getOwnedWizardProject(
  accountId: number,
  projectId: number,
  executor: Pick<Pool, "query"> = getPool(),
): Promise<DbRow | null> {
  const [rows] = await executor.query(
    `SELECT p.*
       FROM procurement_projects_effective p
       JOIN demand_boards b ON b.id = p.partner_board_id AND b.status = 'active'
       JOIN demand_board_grants g
         ON g.board_id = p.partner_board_id AND g.account_id = p.partner_account_id AND g.status = 'active'
      WHERE p.id = ? AND p.source_type = 'partner_agent' AND p.partner_account_id = ?
      LIMIT 1`,
    [projectId, accountId],
  );
  return ((rows as DbRow[])[0] as DbRow | undefined) ?? null;
}

function mapItem(row: DbRow) {
  return {
    id: Number(row.id),
    lotId: row.lot_id == null ? null : Number(row.lot_id),
    lineNo: Number(row.line_no),
    nameZh: s(row.name_zh),
    nameEn: s(row.name_en),
    spec: s(row.spec),
    quantity: n(row.quantity),
    qtyUnit: s(row.qty_unit),
    ugtCode: s(row.ugt_code),
    attributes: json(row.attributes),
    alternativesAllowed: Number(row.alternatives_allowed) === 1,
  };
}

function mapLot(row: DbRow) {
  return {
    id: row.id == null ? null : Number(row.id),
    lotNo: s(row.lot_no),
    title: s(row.title),
    scopeNote: s(row.scope_note),
    qualificationRequirements: s(row.qualification_requirements),
    qualificationRequirementsJson: parseCertRequirements(row.qualification_requirements_json),
    technicalRequirements: s(row.technical_requirements),
    acceptanceMethod: s(row.acceptance_method),
    warrantyTerms: s(row.warranty_terms),
    deliveryDays: n(row.delivery_days),
    deliveryNote: s(row.delivery_note),
    awardMethod: s(row.award_method),
    awardNote: s(row.award_note),
  };
}

function mapAttachment(row: DbRow) {
  return {
    id: Number(row.id),
    versionNo: Number(row.version_no),
    kind: s(row.kind),
    filename: s(row.filename),
    fileUrl: `/api/partner/procurement/attachment-files/${encodeURIComponent(s(row.file_key))}`,
    fileHash: s(row.file_hash),
    sizeBytes: Number(row.size_bytes),
    uploadedAt: n(row.uploaded_at),
    lotNo: s(row.lot_no),
  };
}

/** 编辑回填：字段名严格按主站 ProjectDetail 契约，复制而来的向导无需改回填逻辑。 */
export async function getWizardProjectDetail(accountId: number, projectId: number) {
  const row = await getOwnedWizardProject(accountId, projectId);
  if (!row) return null;
  const pool = getPool();
  const [lots] = await pool.query(
    "SELECT * FROM procurement_lots WHERE project_id = ? ORDER BY lot_no, id",
    [projectId],
  );
  const [items] = await pool.query(
    "SELECT * FROM procurement_items WHERE project_id = ? ORDER BY line_no, id",
    [projectId],
  );
  const [attachments] = await pool.query(
    "SELECT * FROM procurement_attachments WHERE project_id = ? ORDER BY id",
    [projectId],
  );
  const [qaRows] = await pool.query(
    `SELECT qa_deadline_at
       FROM procurement_tender_configs
      WHERE project_id = ? AND version_no = ?
      ORDER BY id DESC LIMIT 1`,
    [projectId, Number(row.version_no)],
  );
  const qaDeadlineAt = Number((qaRows as DbRow[])[0]?.qa_deadline_at ?? 0) || null;

  return {
    id: Number(row.id),
    reference: s(row.reference),
    versionNo: Number(row.version_no),
    status: s(row.status),
    titleZh: s(row.title_zh),
    titleEn: s(row.title_en),
    background: s(row.background),
    otherNotes: s(row.other_notes),
    qaDeadlineAt,
    purpose: s(row.purpose),
    internalProjectNo: s(row.internal_project_no),
    objectTypes: splitList(row.object_types),
    method: s(row.method),
    primaryUgtCode: s(row.primary_ugt_code),
    budgetAmount: n(row.budget_amount),
    budgetCurrency: s(row.budget_currency),
    maxPriceAmount: n(row.max_price_amount),
    budgetPublic: Number(row.budget_public) === 1,
    deliveryCountry: s(row.delivery_country),
    deliveryCountryCode: s(row.delivery_country_code),
    deliveryCity: s(row.delivery_city),
    deliveryAddress: s(row.delivery_address),
    deadlineDate: s(row.deadline_date),
    quoteDeadlineAt: n(row.quote_deadline_at),
    publishedAt: n(row.published_at),
    createdAt: n(row.created_at),
    requirementVerify: s(row.requirement_verify),
    fundVerify: s(row.fund_verify),
    buyerStatus: "",
    backgroundText: s(row.background),
    usageEnv: s(row.usage_env),
    certRequirements: parseCertRequirements(row.cert_requirements),
    incotermVersion: s(row.incoterm_version),
    batchDelivery: Number(row.batch_delivery) === 1,
    batchNote: s(row.batch_note),
    fundingSource: s(row.funding_source),
    contractingMode: s(row.contracting_mode),
    qtyTolerance: s(row.qty_tolerance),
    installNeeds: splitList(row.install_needs),
    logisticsNote: s(row.logistics_note),
    incoterm: s(row.incoterm),
    incotermPlace: s(row.incoterm_place),
    paymentTerms: s(row.payment_terms),
    guarantees: splitList(row.guarantees),
    guaranteeConfig: parseGuarantees(row.guarantee_config, row.guarantees),
    supplierType: s(row.supplier_type) || "any",
    supplierQuals: s(row.supplier_quals),
    supplierConfirmDate: s(row.supplier_confirm_date),
    contractDate: s(row.contract_date),
    compliance: json(row.compliance),
    authorizePublish: Number(row.authorize_publish) === 1,
    contactDisclosure: s(row.contact_disclosure) || "org_only",
    allowPartialBid: Number(row.allow_partial_bid) === 1,
    maxAwardLots: n(row.max_award_lots),
    buyerOrgName: s(row.buyer_name),
    isOwner: true,
    authorization: { status: "none" as const, signerName: null, signedAt: null },
    lots: (lots as DbRow[]).map(mapLot),
    items: (items as DbRow[]).map(mapItem),
    attachments: (attachments as DbRow[]).map(mapAttachment),
    reviews: [],
    itemCount: (items as DbRow[]).length,
  };
}

export async function createWizardProject(
  account: WizardAccount,
  board: WizardBoard,
  buyer: WizardBuyer,
): Promise<{ id: number; reference: string }> {
  const at = Math.floor(Date.now() / 1000);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [ins] = await conn.query<ResultSetHeader>(
      `INSERT INTO procurement_projects
        (buyer_id, reference, status, purpose, source_type,
         partner_account_id, partner_board_id, partner_authorization_id, buyer_name, buyer_type, contact_email,
         authorize_publish, created_at, updated_at)
       VALUES (?, 'PENDING', 'draft', 'real', 'partner_agent',
               ?, ?, ?, ?, '国家行业代理', ?, 0, ?, ?)`,
      [
        buyer.id, account.id, board.id, buyer.authorizationId, buyer.orgName,
        buyer.email || account.email || null, at, at,
      ],
    );
    const projectId = Number(ins.insertId);
    if (!projectId) throw new Error("代理需求草稿创建失败");
    const reference = `OSPR-${new Date(at * 1000).getFullYear()}-${String(projectId).padStart(6, "0")}`;
    await conn.query("UPDATE procurement_projects SET reference = ? WHERE id = ?", [reference, projectId]);
    const noticeId = await createPlatformNoticeDraft(conn as unknown as Pool, { reference, at });
    if (noticeId > 0) {
      await conn.query("UPDATE procurement_projects SET notice_pk = ? WHERE id = ?", [noticeId, projectId]);
    }
    await conn.commit();
    return { id: projectId, reference };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

const EDITABLE_COLUMNS = [
  "title_zh", "title_en", "background", "purpose", "internal_project_no",
  "object_types", "method", "primary_ugt_code", "usage_env", "cert_requirements", "incoterm_version",
  "batch_delivery", "batch_note", "funding_source", "contracting_mode", "qty_tolerance",
  "budget_amount", "budget_currency", "budget_public", "max_price_amount", "other_notes", "delivery_country",
  "delivery_country_code", "delivery_city", "delivery_address", "deadline_date",
  "install_needs", "logistics_note", "incoterm", "incoterm_place", "payment_terms",
  "guarantees", "guarantee_config", "supplier_type", "supplier_quals",
  "quote_deadline_at", "supplier_confirm_date", "contract_date", "compliance",
  "authorize_publish", "contact_disclosure", "allow_partial_bid", "max_award_lots",
] as const;

const COLUMN_BY_KEY = new Map<string, string>();
for (const col of EDITABLE_COLUMNS) {
  COLUMN_BY_KEY.set(col, col);
  COLUMN_BY_KEY.set(col.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()), col);
}

const NOTICE_MAIN_FIELDS = new Set([
  "title_zh", "title_en", "background", "incoterm", "payment_terms", "quote_deadline_at",
]);
const NOTICE_REQUIREMENT_FIELDS = new Set([
  "supplier_quals", "usage_env", "install_needs", "logistics_note", "batch_note",
  "guarantees", "funding_source", "qty_tolerance", "other_notes",
  "delivery_country", "delivery_city", "delivery_address",
]);
const NOTICE_NUMERIC_REQUIREMENT_FIELDS = new Set(["max_price_amount"]);
const NOTICE_LABEL_FIELDS = new Set(["primary_ugt_code"]);
const NOTICE_COUNTRY_FIELDS = new Set(["delivery_country_code"]);
const RETIRED_FIELDS = new Set(["contracting_mode", "allow_partial_bid"]);

function isNoticeField(col: string): boolean {
  return NOTICE_MAIN_FIELDS.has(col)
    || NOTICE_REQUIREMENT_FIELDS.has(col)
    || NOTICE_NUMERIC_REQUIREMENT_FIELDS.has(col)
    || NOTICE_LABEL_FIELDS.has(col)
    || NOTICE_COUNTRY_FIELDS.has(col);
}

export async function patchWizardProject(
  accountId: number,
  projectId: number,
  fields: Record<string, unknown>,
): Promise<{ changed: number }> {
  const project = await getOwnedWizardProject(accountId, projectId);
  if (!project) throw new WizardError(403, "无权操作该需求");
  if (project.status !== "draft" && project.status !== "need_info") {
    throw new WizardError(409, "只有草稿或被退回的需求可以编辑");
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  const noticeOverrides: Record<string, unknown> = {};
  let changed = 0;
  for (const [key, rawValue] of Object.entries(fields ?? {})) {
    const col = COLUMN_BY_KEY.get(key);
    if (!col || rawValue === undefined) continue;
    if (RETIRED_FIELDS.has(col)) continue;
    let value: unknown = rawValue;
    if (col === "cert_requirements") value = serializeCertRequirements(rawValue);
    else if (col === "guarantee_config") value = serializeGuarantees(rawValue);
    else if (col === "compliance" && rawValue != null && typeof rawValue !== "string") value = JSON.stringify(rawValue);
    else if (Array.isArray(rawValue)) value = rawValue.join(",");
    if (value === "") value = null;
    if (col === "method" && String(value) !== "rfq") {
      throw new WizardError(400, "当前只开放 RFQ 询价采购");
    }
    if (col === "object_types") {
      const types = String(value ?? "").split(",").map((x) => x.trim()).filter(Boolean);
      if (types.length === 0 || types.some((x) => !["goods", "service"].includes(x))) {
        throw new WizardError(400, "RFQ 仅适用于货物或标准服务");
      }
    }
    changed++;
    if (isNoticeField(col)) {
      noticeOverrides[col] = value;
    } else {
      sets.push(`\`${col}\` = ?`);
      params.push(value);
    }
  }
  if (changed === 0) return { changed: 0 };
  const at = Math.floor(Date.now() / 1000);
  sets.push("p.updated_at = ?");
  params.push(at, projectId, accountId);
  const [updateRes] = await getPool().query(
    `UPDATE procurement_projects p
        JOIN partner_accounts a ON a.id = p.partner_account_id
        SET ${sets.join(", ")}
      WHERE p.id = ? AND p.partner_account_id = ? AND p.status IN ('draft', 'need_info')`,
    params,
  );
  if (Number((updateRes as { affectedRows?: number }).affectedRows ?? 0) === 0) {
    throw new WizardError(409, "需求状态已变化，请刷新后再编辑");
  }
  try {
    await syncProjectNoticeDraft(getPool(), projectId, at, noticeOverrides);
  } catch (err) {
    console.warn("[procurement] 代理需求 notice 草稿同步失败:", (err as Error).message);
  }
  return { changed };
}

interface LotBody {
  lotNo?: string;
  title?: string;
  scopeNote?: string;
  qualificationRequirements?: string;
  qualificationRequirementsJson?: unknown;
  technicalRequirements?: string;
  acceptanceMethod?: string;
  warrantyTerms?: string;
  deliveryDays?: number | string | null;
  deliveryNote?: string;
  awardMethod?: string;
  awardNote?: string;
}

interface ItemBody {
  lotNo?: string | null;
  nameZh?: string;
  nameEn?: string;
  spec?: string;
  quantity?: number | string | null;
  qtyUnit?: string;
  ugtCode?: string;
  attributes?: unknown;
  alternativesAllowed?: boolean;
}

export async function replaceWizardItems(
  accountId: number,
  projectId: number,
  lots: LotBody[],
  items: ItemBody[],
): Promise<{ itemCount: number }> {
  const project = await getOwnedWizardProject(accountId, projectId);
  if (!project) throw new WizardError(403, "无权操作该需求");
  if (project.status !== "draft" && project.status !== "need_info") {
    throw new WizardError(409, "只有草稿或被退回的需求可以编辑明细");
  }
  if (items.some((it) => !String(it.nameZh ?? "").trim())) throw new WizardError(400, "明细产品名称必填");
  if (lots.some((l) => !String(l.lotNo ?? "").trim() || !String(l.title ?? "").trim())) {
    throw new WizardError(400, "标包号与名称必填");
  }

  const at = Math.floor(Date.now() / 1000);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [locked] = await conn.query(
      "SELECT status FROM procurement_projects WHERE id = ? AND partner_account_id = ? FOR UPDATE",
      [projectId, accountId],
    );
    const lockedRow = (locked as DbRow[])[0];
    if (!lockedRow) throw new WizardError(403, "无权操作该需求");
    if (lockedRow.status !== "draft" && lockedRow.status !== "need_info") {
      throw new WizardError(409, "需求状态已变化，请刷新后再编辑明细");
    }
    await conn.query("DELETE FROM procurement_items WHERE project_id = ?", [projectId]);
    await conn.query("DELETE FROM procurement_lots WHERE project_id = ?", [projectId]);
    const lotIds = new Map<string, number>();
    for (const lot of lots) {
      const lotNo = String(lot.lotNo).trim();
      const [ins] = await conn.query<ResultSetHeader>(
        `INSERT INTO procurement_lots
          (project_id, lot_no, title, scope_note, qualification_requirements,
           qualification_requirements_json, technical_requirements, acceptance_method,
           warranty_terms, delivery_days, delivery_note, award_method, award_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          projectId, lotNo, String(lot.title).trim(), lot.scopeNote ?? null,
          lot.qualificationRequirements ?? null,
          lot.qualificationRequirementsJson == null ? null : JSON.stringify(lot.qualificationRequirementsJson),
          lot.technicalRequirements ?? null, lot.acceptanceMethod ?? null, lot.warrantyTerms ?? null,
          lot.deliveryDays == null || lot.deliveryDays === "" ? null : Number(lot.deliveryDays),
          lot.deliveryNote ?? null, lot.awardMethod ?? null, lot.awardNote ?? null, at,
        ],
      );
      lotIds.set(lotNo, Number(ins.insertId));
    }
    let line = 0;
    for (const item of items) {
      line += 1;
      const lotNo = item.lotNo == null ? "" : String(item.lotNo).trim();
      await conn.query(
        `INSERT INTO procurement_items
          (project_id, lot_id, line_no, name_zh, name_en, spec, quantity, qty_unit,
           ugt_code, attributes, alternatives_allowed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          projectId, lotNo ? lotIds.get(lotNo) ?? null : null, line,
          String(item.nameZh ?? "").trim(), item.nameEn ?? null, item.spec ?? null,
          item.quantity == null || item.quantity === "" ? 0 : Number(item.quantity),
          item.qtyUnit || "件", item.ugtCode ?? null,
          item.attributes == null ? null : JSON.stringify(item.attributes),
          item.alternativesAllowed === false ? 0 : 1, at,
        ],
      );
    }
    await conn.query("UPDATE procurement_projects SET updated_at = ? WHERE id = ?", [at, projectId]);
    await syncProjectNoticeDraft(conn as unknown as Pool, projectId, at).catch((err) => {
      console.warn("[procurement] 代理需求明细 notice 草稿同步失败:", (err as Error).message);
    });
    await conn.commit();
    return { itemCount: line };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function submitWizardProject(
  accountId: number,
  projectId: number,
  listConsistencyConfirmed: boolean,
): Promise<{ status: string; versionNo: number; reference: string }> {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [lockRows] = await conn.query(
      "SELECT id FROM procurement_projects WHERE id = ? FOR UPDATE",
      [projectId],
    );
    const lockedProject = (lockRows as DbRow[])[0];
    if (!lockedProject) {
      await conn.rollback();
      throw new WizardError(403, "无权操作该需求");
    }
    const [rows] = await conn.query(
      "SELECT * FROM procurement_projects_effective WHERE id = ? LIMIT 1",
      [projectId],
    );
    const row = (rows as DbRow[])[0];
    if (!row || row.source_type !== "partner_agent" || Number(row.partner_account_id) !== accountId) {
      await conn.rollback();
      throw new WizardError(403, "无权操作该需求");
    }
    if (row.status !== "draft" && row.status !== "need_info") {
      await conn.rollback();
      throw new WizardError(409, "当前状态不可提交");
    }
    const [boardRows] = await conn.query(
      `SELECT b.country_code
         FROM demand_boards b
         JOIN demand_board_grants g
           ON g.board_id = b.id AND g.account_id = ? AND g.status = 'active'
        WHERE b.id = ? AND b.status = 'active'
        LIMIT 1`,
      [accountId, row.partner_board_id],
    );
    const board = (boardRows as DbRow[])[0];
    if (!board) {
      await conn.rollback();
      throw new WizardError(403, "当前账号没有该发布板块的有效授权");
    }
    if (s(row.delivery_country_code) !== s(board.country_code)) {
      await conn.rollback();
      throw new WizardError(400, "交付国家/地区必须与国家行业代理板块一致");
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const [buyerAuthRows] = await conn.query(
      `SELECT b.user_id, b.status AS buyer_status, a.main_user_id, p.partner_authorization_id
         FROM procurement_projects p
         JOIN procurement_buyers b ON b.id = p.buyer_id
         JOIN partner_accounts a ON a.id = p.partner_account_id
        WHERE p.id = ? LIMIT 1`,
      [projectId],
    );
    const buyerAuth = (buyerAuthRows as DbRow[])[0];
    if (!buyerAuth || s(buyerAuth.buyer_status) !== "verified") {
      await conn.rollback();
      throw new WizardError(409, "采购主体认证已失效，请更新认证后再提交");
    }
    if (Number(buyerAuth.user_id) !== Number(buyerAuth.main_user_id)) {
      const authorizationId = Number(buyerAuth.partner_authorization_id ?? 0);
      const [validAuthRows] = await conn.query(
        `SELECT id FROM partner_procurement_authorizations
          WHERE partner_account_id = ? AND buyer_id = ? AND status = 'active'
            AND valid_from <= ? AND valid_until >= ?
            AND (board_id IS NULL OR board_id = ?)
          ORDER BY (id = ?) DESC, id DESC
          LIMIT 1`,
        [accountId, row.buyer_id, nowSec, nowSec, row.partner_board_id, authorizationId],
      );
      if ((validAuthRows as DbRow[]).length === 0) {
        await conn.rollback();
        throw new WizardError(403, "采购主体代理授权已过期、被撤销或不包含该板块，请重新取得授权");
      }
      const currentAuthorizationId = Number((validAuthRows as DbRow[])[0].id);
      if (currentAuthorizationId !== authorizationId) {
        await conn.query("UPDATE procurement_projects SET partner_authorization_id = ? WHERE id = ?", [
          currentAuthorizationId,
          projectId,
        ]);
        buyerAuth.partner_authorization_id = currentAuthorizationId;
      }
    }
    if (s(row.method) !== "rfq") {
      await conn.rollback();
      throw new WizardError(400, "当前只开放 RFQ 询价采购");
    }
    if (listConsistencyConfirmed !== true) {
      await conn.rollback();
      throw new WizardError(400, "请先确认采购清单附件为最终版本");
    }
    const [purchaseListRows] = await conn.query(
      `SELECT id FROM procurement_attachments
        WHERE project_id = ? AND version_no = 0 AND kind = 'purchase_list'
        LIMIT 1`,
      [projectId],
    );
    if ((purchaseListRows as DbRow[]).length === 0) {
      await conn.rollback();
      throw new WizardError(400, "提交前必须至少上传一份“采购清单”附件");
    }
    const [procurementFileRows] = await conn.query(
      `SELECT id FROM procurement_attachments
        WHERE project_id = ? AND version_no = 0 AND kind IN ('requirement', 'tech_doc')
        LIMIT 1`,
      [projectId],
    );
    if ((procurementFileRows as DbRow[]).length === 0) {
      await conn.rollback();
      throw new WizardError(400, "提交前必须至少上传一份采购需求说明书或技术规格书");
    }
    const now = Math.floor(Date.now() / 1000);
    const [itemRows] = await conn.query(
      "SELECT * FROM procurement_items WHERE project_id = ? ORDER BY line_no, id",
      [projectId],
    );
    const items = itemRows as DbRow[];
    const missing: string[] = [];
    if (!s(row.title_zh).trim()) missing.push("项目名称（中文）");
    if (!s(row.background).trim()) missing.push("项目背景 / 采购目的");
    if (!s(row.purpose).trim()) missing.push("采购性质");
    if (!s(row.object_types).trim()) missing.push("采购对象");
    if (splitList(row.object_types).some((x) => !["goods", "service"].includes(x))) missing.push("RFQ 仅适用于货物或标准服务");
    const selectedUgt = s(row.primary_ugt_code).trim()
      || s(items.find((it) => s(it.ugt_code).trim())?.ugt_code).trim();
    const categoryLevel = backboneNodeLevel(selectedUgt);
    if (categoryLevel < 1 || categoryLevel > 3) missing.push("采购品类（UGT 一级至三级）");
    if (!s(row.budget_currency).trim()) missing.push("预算币种");
    if (!/^[A-Z]{3}$/.test(s(row.budget_currency))) missing.push("有效币种");
    const budgetAmount = row.budget_amount == null || row.budget_amount === "" ? null : Number(row.budget_amount);
    const maxPriceAmount = row.max_price_amount == null || row.max_price_amount === "" ? null : Number(row.max_price_amount);
    if (
      budgetAmount != null && Number.isFinite(budgetAmount)
      && maxPriceAmount != null && Number.isFinite(maxPriceAmount)
      && maxPriceAmount > budgetAmount
    ) {
      missing.push("最高限价不能高于预算金额");
    }
    if (!s(row.delivery_country).trim()) missing.push("交付国家");
    if (!row.quote_deadline_at) missing.push("报价截止时间");
    if (Number(row.quote_deadline_at) <= now) missing.push("报价截止时间必须晚于当前时间");
    if (Number(row.authorize_publish) !== 1) missing.push("发布授权");
    if (missing.length > 0) {
      await conn.rollback();
      throw new WizardError(400, `提交前请补全：${missing.join("、")}`);
    }

    const primary = s(items[0]?.ugt_code) || s(row.primary_ugt_code) || selectedUgt;
    // 与主站同一条查重规则：同一采购主体 + 同一主品目 + 同一报价截止时间。
    // 先锁采购主体行，串行化同一主体的并发提交，避免两笔同时进入审核。
    await conn.query("SELECT id FROM procurement_buyers WHERE id = ? FOR UPDATE", [row.buyer_id]);
    const duplicateKey = {
      buyerId: Number(row.buyer_id),
      ugtCode: primary,
      quoteDeadlineAt: Number(row.quote_deadline_at ?? 0),
      titleZh: s(row.title_zh),
    };
    const linkedProjectId = Number(row.duplicate_of_project_id ?? 0);
    const existingLink = linkedProjectId
      ? await findActiveDuplicateById(conn, linkedProjectId, duplicateKey)
      : null;
    const duplicate = existingLink ?? await findActiveDuplicate(conn, duplicateKey, projectId);
    if (duplicate) {
      if (linkedProjectId !== duplicate.id) {
        await conn.query(
          "UPDATE procurement_projects SET duplicate_of_project_id = ?, updated_at = ? WHERE id = ?",
          [duplicate.id, now, projectId],
        );
        await conn.query(
          `INSERT INTO procurement_events
             (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
           VALUES (?, ?, 'partner', ?, 'duplicate_linked', ?, ?)`,
          [
            projectId,
            Number(row.version_no),
            accountId,
            JSON.stringify({
              duplicateOfProjectId: duplicate.id,
              duplicateOfReference: duplicate.reference,
              matchedBy: duplicateKey.ugtCode.trim()
                ? ["buyer_id", "primary_ugt_code", "quote_deadline_at"]
                : ["buyer_id", "title_zh", "quote_deadline_at"],
              buyerId: duplicateKey.buyerId,
              ugtCode: duplicateKey.ugtCode,
              titleZh: duplicateKey.titleZh,
              quoteDeadlineAt: duplicateKey.quoteDeadlineAt,
            }),
            now,
          ],
        );
      }
      await conn.commit();
      throw new WizardError(
        409,
        `该需求与已有需求 ${duplicate.reference} 属于同一采购主体、同一主品目、同一报价截止时间，已关联到该需求，不会重复提交或发布`,
        "DUPLICATE_REQUIREMENT",
      );
    }
    if (linkedProjectId) {
      // 原需求已关闭/被退回，或本需求修改了主品目/截止时间：旧关联失效，允许重新提交。
      await conn.query(
        "UPDATE procurement_projects SET duplicate_of_project_id = NULL, updated_at = ? WHERE id = ?",
        [now, projectId],
      );
    }
    const versionNo = Number(row.version_no) + 1;
    // 审核的唯一依据：提交时冻结主表 + 标包 + 明细 + 当前草稿附件清单，并记录内容哈希。
    const [lots] = await conn.query(
      "SELECT * FROM procurement_lots WHERE project_id = ? ORDER BY lot_no, id",
      [projectId],
    );
    const [attachments] = await conn.query(
      "SELECT * FROM procurement_attachments WHERE project_id = ? AND version_no = 0 ORDER BY id",
      [projectId],
    );
    const editable: Record<string, unknown> = {};
    for (const col of EDITABLE_COLUMNS) editable[col] = row[col] ?? null;
    editable.primary_ugt_code = primary || null;
    const snapshot = {
      project: editable,
      lots: lots as DbRow[],
      items,
      attachments: attachments as DbRow[],
    };
    const contentHash = crypto
      .createHash("sha256")
      .update(JSON.stringify(snapshot), "utf8")
      .digest("hex");
    await conn.query(
      `INSERT INTO procurement_revisions
        (project_id, version_no, snapshot, content_hash, confirmed_by, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [projectId, versionNo, JSON.stringify(snapshot), contentHash, accountId, now],
    );
    await conn.query(
      `UPDATE procurement_projects
          SET status = 'under_review', version_no = ?,
              submitted_at = ?, updated_at = ?, requirement_verify = 'pending', review_note = ''
        WHERE id = ?`,
      [versionNo, now, now, projectId],
    );
    await conn.query(
      "UPDATE procurement_attachments SET version_no = ? WHERE project_id = ? AND version_no = 0",
      [versionNo, projectId],
    );
    await conn.query(
      `INSERT INTO procurement_events
        (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'partner', ?, 'partner_submitted', ?, ?)`,
      [projectId, versionNo, accountId, JSON.stringify({
        label: "提交审核",
        tone: null,
        note: null,
        buyerAuthorizationId: buyerAuth.partner_authorization_id ?? null,
        buyerAuthorizationMode: Number(buyerAuth.user_id) === Number(buyerAuth.main_user_id) ? "self" : "delegated",
      }), now],
    );
    await syncProjectNoticeDraft(conn as unknown as Pool, projectId, now, { primary_ugt_code: primary || null }).catch((err) => {
      console.warn("[procurement] 代理需求提交 notice 草稿同步失败:", (err as Error).message);
    });
    await conn.commit();
    try {
      await runWizardAutoReview(getPool(), projectId, versionNo, now);
    } catch (err) {
      console.warn("[procurement] 代理需求自动初审失败:", (err as Error).message);
    }
    return { status: "under_review", versionNo, reference: s(row.reference) };
  } catch (err) {
    if (!(err instanceof WizardError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * 主站审核通过（approved）后，由发布方确认发布；与主站 RFQ 的确认发布口径一致。
 * 写入同一 notice 聚合并创建标讯，之后由后台商机抽取任务生成平台整理。
 */
export async function confirmWizardPublish(
  accountId: number,
  projectId: number,
): Promise<{ status: string; tenderNo?: string }> {
  const at = Math.floor(Date.now() / 1000);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [lockedRows] = await conn.query(
      "SELECT id, status FROM procurement_projects WHERE id = ? AND source_type = 'partner_agent' AND partner_account_id = ? FOR UPDATE",
      [projectId, accountId],
    );
    if ((lockedRows as DbRow[]).length === 0) {
      await conn.rollback();
      throw new WizardError(403, "无权操作该需求");
    }
    const [rows] = await conn.query(
      "SELECT * FROM procurement_projects_effective WHERE id = ? LIMIT 1",
      [projectId],
    );
    const row = (rows as DbRow[])[0];
    if (!row) {
      await conn.rollback();
      throw new WizardError(404, "需求不存在");
    }
    const status = s(row.status);
    if (status === "published") {
      const [tenderRows] = await conn.query(
        "SELECT tender_no FROM procurement_tenders WHERE project_id = ? AND version_no = ? ORDER BY id DESC LIMIT 1",
        [projectId, Number(row.version_no)],
      );
      await conn.commit();
      const tenderNo = s((tenderRows as DbRow[])[0]?.tender_no);
      return { status: "published", ...(tenderNo && tenderNo !== "PENDING" ? { tenderNo } : {}) };
    }
    if (status !== "approved") {
      await conn.rollback();
      throw new WizardError(409, "审核通过后才能确认发布");
    }
    if (s(row.method) !== "rfq") {
      await conn.rollback();
      throw new WizardError(409, "当前仅支持确认发布 RFQ");
    }
    if (!row.quote_deadline_at || Number(row.quote_deadline_at) <= at) {
      await conn.rollback();
      throw new WizardError(409, "报价截止时间已过，不能发布");
    }
    const [buyerRows] = await conn.query(
      "SELECT org_name, user_id FROM procurement_buyers WHERE id = ? LIMIT 1",
      [row.buyer_id],
    );
    const buyer = (buyerRows as DbRow[])[0];
    if (!buyer) {
      await conn.rollback();
      throw new WizardError(409, "采购主体不存在");
    }
    const [attachmentRows] = await conn.query(
      `SELECT filename, file_key, file_hash, size_bytes
         FROM procurement_attachments
        WHERE project_id = ? AND version_no = ?
        ORDER BY id`,
      [projectId, Number(row.version_no)],
    );
    const noticePk = await upsertProjection(
      conn as unknown as Pool,
      {
        projectId,
        noticePk: row.notice_pk == null ? null : Number(row.notice_pk),
        reference: String(row.reference),
        buyerOrgName: String(buyer.org_name ?? ""),
        buyerUserId: buyer.user_id == null ? null : Number(buyer.user_id),
        row: row as ProjectRow,
        description: buildPublicDescription(row as ProjectRow, []),
        attachments: attachmentRows as Array<{
          filename: string;
          file_key: string;
          file_hash: string;
          size_bytes: number;
        }>,
      },
      at,
    );
    if (noticePk && noticePk !== Number(row.notice_pk ?? 0)) {
      await conn.query("UPDATE procurement_projects SET notice_pk = ? WHERE id = ?", [noticePk, projectId]);
    }
    if (noticePk) {
      await conn.query(
        `INSERT INTO platform_notice_guard (notice_id, reference, user_id, expected_notice_type)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE reference = VALUES(reference), user_id = VALUES(user_id),
           expected_notice_type = VALUES(expected_notice_type)`,
        [noticePk, String(row.reference), buyer.user_id == null ? null : Number(buyer.user_id), "RFQ"],
      );
    }
    let tenderNo = "";
    const [tenderRows] = await conn.query(
      "SELECT id, tender_no FROM procurement_tenders WHERE project_id = ? AND version_no = ? ORDER BY id DESC LIMIT 1",
      [projectId, Number(row.version_no)],
    );
    const existingTender = (tenderRows as DbRow[])[0];
    if (existingTender) {
      tenderNo = s(existingTender.tender_no);
    } else {
      const [tenderIns] = await conn.query<ResultSetHeader>(
        `INSERT INTO procurement_tenders
           (project_id, version_no, tender_no, publish_mode, sealed, award_method, status,
            published_at, deadline_at, deadline_tz, created_at)
         VALUES (?, ?, 'PENDING', 'public', 1, 'lowest_price', 'published', ?, ?, 'Asia/Shanghai', ?)`,
        [projectId, Number(row.version_no), at, row.quote_deadline_at, at],
      );
      const tenderId = Number(tenderIns.insertId);
      tenderNo = `OSPT-${new Date(at * 1000).getFullYear()}-${String(tenderId).padStart(6, "0")}`;
      await conn.query("UPDATE procurement_tenders SET tender_no = ? WHERE id = ?", [tenderNo, tenderId]);
    }
    await conn.query(
      "UPDATE procurement_projects SET status = 'published', published_at = ?, updated_at = ? WHERE id = ?",
      [at, at, projectId],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'partner', ?, 'publish_confirmed', ?, ?)`,
      [projectId, Number(row.version_no), accountId, JSON.stringify({ tenderNo, noticePk }), at],
    );
    await conn.commit();
    return { status: "published", ...(tenderNo ? { tenderNo } : {}) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * 代理方撤回自己发布的需求：与主站同一终态（closed/withdrawn）、撤投影、
 * 取消未完成标讯并写审计。原因必填；已关闭项目不能再次撤回。
 */
export async function withdrawWizardProject(
  accountId: number,
  projectId: number,
  reasonRaw: string,
): Promise<{ status: "closed" }> {
  const reason = String(reasonRaw ?? "").trim();
  if (reason.length < 4) {
    throw new WizardError(400, "撤回必须填写不少于 4 个字的原因");
  }
  const now = Math.floor(Date.now() / 1000);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT id, status, version_no, notice_pk
         FROM procurement_projects
        WHERE id = ? AND source_type = 'partner_agent' AND partner_account_id = ?
        FOR UPDATE`,
      [projectId, accountId],
    );
    const row = (rows as DbRow[])[0];
    if (!row) {
      await conn.rollback();
      throw new WizardError(403, "无权操作该需求");
    }
    const status = s(row.status);
    if (!["need_info", "submitted", "under_review", "approved", "published"].includes(status)) {
      await conn.rollback();
      throw new WizardError(409, "当前状态不可撤回");
    }
    const noticePk = row.notice_pk == null ? null : Number(row.notice_pk);
    await conn.query(
      `UPDATE procurement_projects
          SET status = 'closed', close_reason = 'withdrawn', notice_pk = NULL, updated_at = ?
        WHERE id = ?`,
      [now, projectId],
    );
    await conn.query(
      "UPDATE procurement_tenders SET status = 'cancelled' WHERE project_id = ? AND status IN ('published','closed')",
      [projectId],
    );
    if (noticePk) {
      // 主站搜索增量会抓最近 10 分钟 last_fetched_at 的行；lifecycle=0 使其从索引移除。
      await conn.query(
        "UPDATE notice SET lifecycle = 0, last_fetched_at = ? WHERE id = ?",
        [now, noticePk],
      );
      await conn.query("DELETE FROM platform_notice_guard WHERE notice_id = ?", [noticePk]);
    }
    const [revisionRows] = await conn.query(
      "SELECT content_hash FROM procurement_revisions WHERE project_id = ? AND version_no = ? LIMIT 1",
      [projectId, Number(row.version_no)],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'partner', ?, 'withdrawn', ?, ?)`,
      [
        projectId,
        Number(row.version_no),
        accountId,
        JSON.stringify({
          reason: reason.slice(0, 255),
          previousStatus: status,
          noticeId: noticePk,
          contentHash: String((revisionRows as DbRow[])[0]?.content_hash ?? ""),
        }),
        now,
      ],
    );
    await conn.commit();
    return { status: "closed" };
  } catch (err) {
    if (!(err instanceof WizardError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * 代理方顺延自己发布 RFQ 的报价截止时间。
 * 规则与主站一致：只许 published RFQ 顺延、必须晚于当前及原截止、必须 4 字原因；
 * 同步 tender / project / 未完成响应密封期 / notice 投影，并追加审计事件。
 */
export async function extendWizardProjectDeadline(
  accountId: number,
  projectId: number,
  newDeadlineRaw: number,
  reasonRaw: string,
): Promise<{ status: string; oldDeadlineAt: number; newDeadlineAt: number }> {
  const reason = String(reasonRaw ?? "").trim();
  if (reason.length < 4) {
    throw new WizardError(400, "延长截止时间必须填写不少于 4 个字的原因");
  }
  const now = Math.floor(Date.now() / 1000);
  const newDeadlineAt = Math.floor(Number(newDeadlineRaw));
  if (!Number.isFinite(newDeadlineAt) || newDeadlineAt <= now || newDeadlineAt > now + 365 * 86_400) {
    throw new WizardError(400, "新的报价截止时间不合法");
  }
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT p.id, p.status, p.version_no, p.method, p.notice_pk, p.reference,
              b.user_id AS buyer_user_id,
              t.id AS tender_id, t.deadline_at AS tender_deadline
         FROM procurement_projects p
         LEFT JOIN procurement_buyers b ON b.id = p.buyer_id
         JOIN procurement_tenders t ON t.id = (
           SELECT MAX(t2.id) FROM procurement_tenders t2 WHERE t2.project_id = p.id
         )
        WHERE p.id = ? AND p.source_type = 'partner_agent' AND p.partner_account_id = ?
        FOR UPDATE`,
      [projectId, accountId],
    );
    const row = (rows as DbRow[])[0];
    if (!row) {
      await conn.rollback();
      throw new WizardError(403, "无权操作该需求");
    }
    if (s(row.status) !== "published" || s(row.method) !== "rfq") {
      await conn.rollback();
      throw new WizardError(409, "仅报价中的 RFQ 可以延长截止时间");
    }
    const oldDeadlineAt = Number(row.tender_deadline ?? 0);
    if (!oldDeadlineAt || oldDeadlineAt <= now || newDeadlineAt <= oldDeadlineAt) {
      await conn.rollback();
      throw new WizardError(400, "新的报价截止时间必须晚于当前截止时间");
    }
    const [upd] = await conn.query(
      "UPDATE procurement_tenders SET deadline_at = ? WHERE id = ? AND status = 'published'",
      [newDeadlineAt, Number(row.tender_id)],
    );
    if (Number((upd as { affectedRows?: number }).affectedRows ?? 0) === 0) {
      await conn.rollback();
      throw new WizardError(409, "标讯已不在报价中，不能延期");
    }
    await conn.query(
      "UPDATE procurement_projects SET updated_at = ? WHERE id = ?",
      [now, projectId],
    );
    await conn.query(
      `UPDATE procurement_responses SET sealed_until = ?, updated_ts = ?
        WHERE project_id = ? AND version_no = ? AND status IN ('draft','submitted','withdrawn')`,
      [newDeadlineAt, now, projectId, Number(row.version_no)],
    );
    if (row.notice_pk != null) {
      await conn.query(
        `UPDATE notice SET deadline_at = ?, deadline_state = 1, last_fetched_at = ?
          WHERE id = ? AND entry_source = 2`,
        [newDeadlineAt, now, Number(row.notice_pk)],
      );
    }
    const [amendRows] = await conn.query(
      `SELECT COUNT(*) AS n FROM procurement_events
        WHERE project_id = ? AND kind IN ('deadline_extended','addendum_published')`,
      [projectId],
    );
    const amendmentNo = Number((amendRows as DbRow[])[0]?.n ?? 0) + 1;
    const [revisionRows] = await conn.query(
      "SELECT content_hash FROM procurement_revisions WHERE project_id = ? AND version_no = ? LIMIT 1",
      [projectId, Number(row.version_no)],
    );
    const contentHash = s((revisionRows as DbRow[])[0]?.content_hash);
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, 'partner', ?, 'deadline_extended', ?, ?)`,
      [
        projectId,
        Number(row.version_no),
        Number(row.tender_id),
        accountId,
        JSON.stringify({
          oldDeadlineAt,
          newDeadlineAt,
          reason: reason.slice(0, 255),
          amendmentNo,
          noticeVersion: 1 + amendmentNo,
          contentHash,
        }),
        now,
      ],
    );
    await conn.commit();
    const db = getPool();
    const reference = s(row.reference);
    const deadlinePayload = {
      reference,
      projectId,
      tenderId: Number(row.tender_id),
      oldDeadlineDate: shanghaiDate(oldDeadlineAt),
      newDeadlineDate: shanghaiDate(newDeadlineAt),
    };
    if (Number(row.buyer_user_id ?? 0) > 0) {
      await notifyUser(db, Number(row.buyer_user_id), {
        type: "procurement.deadline_extended",
        link: `/rfq/${projectId}/publish`,
        refId: projectId,
        payload: deadlinePayload,
        dedupeKey: `procurement.deadline_extended:${row.tender_id}:${newDeadlineAt}`,
      });
    }
    const [participants] = await db.query(
      `SELECT DISTINCT supplier_id FROM procurement_responses
        WHERE project_id = ? AND version_no = ?
          AND status IN ('submitted','withdrawn','evaluated','disqualified','awarded','not_awarded')`,
      [projectId, Number(row.version_no)],
    );
    for (const participant of participants as DbRow[]) {
      await notifySupplier(db, Number(participant.supplier_id), {
        type: "procurement.deadline_extended",
        link: `/rfq/${projectId}/quote`,
        refId: projectId,
        payload: deadlinePayload,
        dedupeKey: `procurement.deadline_extended:${row.tender_id}:${newDeadlineAt}:supplier:${Number(participant.supplier_id)}`,
      });
    }
    return { status: "published", oldDeadlineAt, newDeadlineAt };
  } catch (err) {
    if (!(err instanceof WizardError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * 代理方发布补遗 / 文字更正。
 * 只能以追加事件的方式发布，不改冻结 revision；重大变更必须撤回后重发。
 */
export async function addWizardAddendum(
  accountId: number,
  projectId: number,
  input: {
    title: string;
    body: string;
    changeType: "clarification" | "correction" | "major";
    nonSubstantiveAttestation: boolean;
  },
): Promise<{ amendmentNo: number; noticeVersion: number; contentHash: string }> {
  const title = String(input.title ?? "").trim();
  const body = String(input.body ?? "").trim();
  if (title.length < 2 || title.length > 120 || body.length < 4 || body.length > 4000) {
    throw new WizardError(400, "补遗标题需 2–120 字，正文需 4–4000 字");
  }
  if (input.changeType === "major") {
    throw new WizardError(409, "改变采购范围、供应商资格或评标办法的，不能作为补遗发布；请撤回后重发");
  }
  if (
    (input.changeType !== "clarification" && input.changeType !== "correction")
    || input.nonSubstantiveAttestation !== true
  ) {
    throw new WizardError(400, "发布补遗前必须确认不改变采购范围、供应商资格和评标办法");
  }
  const now = Math.floor(Date.now() / 1000);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT p.id, p.version_no, p.status, p.method, p.reference
         FROM procurement_projects p
        WHERE p.id = ? AND p.source_type = 'partner_agent' AND p.partner_account_id = ?
        FOR UPDATE`,
      [projectId, accountId],
    );
    const row = (rows as DbRow[])[0];
    if (!row) {
      await conn.rollback();
      throw new WizardError(403, "无权为该需求发布补遗");
    }
    if (s(row.status) !== "published" || s(row.method) !== "rfq") {
      await conn.rollback();
      throw new WizardError(409, "仅报价中的 RFQ 可以发布补遗或更正");
    }
    const [tenderRows] = await conn.query(
      "SELECT id, status FROM procurement_tenders WHERE project_id = ? ORDER BY version_no DESC, id DESC LIMIT 1",
      [projectId],
    );
    const tender = (tenderRows as DbRow[])[0];
    if (!tender || s(tender.status) !== "published") {
      await conn.rollback();
      throw new WizardError(409, "仅报价中的 RFQ 可以发布补遗或更正");
    }
    const [revisionRows] = await conn.query(
      "SELECT content_hash FROM procurement_revisions WHERE project_id = ? AND version_no = ? LIMIT 1",
      [projectId, Number(row.version_no)],
    );
    const contentHash = s((revisionRows as DbRow[])[0]?.content_hash);
    const [amendRows] = await conn.query(
      `SELECT COUNT(*) AS n FROM procurement_events
        WHERE project_id = ? AND kind IN ('deadline_extended','addendum_published')`,
      [projectId],
    );
    const amendmentNo = Number((amendRows as DbRow[])[0]?.n ?? 0) + 1;
    const noticeVersion = 1 + amendmentNo;
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, tender_id, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, ?, 'partner', ?, 'addendum_published', ?, ?)`,
      [
        projectId,
        Number(row.version_no),
        Number(tender.id),
        accountId,
        JSON.stringify({
          title,
          body,
          amendmentNo,
          noticeVersion,
          contentHash,
          changeType: input.changeType,
          nonSubstantiveAttestation: true,
        }),
        now,
      ],
    );
    await conn.query("UPDATE procurement_projects SET updated_at = ? WHERE id = ?", [now, projectId]);
    await conn.commit();
    const db = getPool();
    const [participants] = await db.query(
      `SELECT DISTINCT supplier_id FROM procurement_responses
        WHERE project_id = ? AND version_no = ?
          AND status IN ('submitted','withdrawn','evaluated','disqualified','awarded','not_awarded')`,
      [projectId, Number(row.version_no)],
    );
    for (const participant of participants as DbRow[]) {
      await notifySupplier(db, Number(participant.supplier_id), {
        type: "procurement.amended",
        link: `/rfq/${projectId}`,
        refId: projectId,
        payload: {
          reference: s(row.reference),
          title,
          noticeVersion,
        },
        dedupeKey: `procurement.amended:${projectId}:${noticeVersion}:supplier:${Number(participant.supplier_id)}`,
      });
    }
    return { amendmentNo, noticeVersion, contentHash };
  } catch (err) {
    if (!(err instanceof WizardError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * 代理方以采购方身份公开答复供应商问题。
 * 与主站相同：必须确认不改变采购条件，并在报价截止且标讯仍为 published 时才能答复。
 */
export async function answerWizardQuestion(
  accountId: number,
  questionId: number,
  answerRaw: string,
  nonSubstantiveAttestation: boolean,
): Promise<{ id: number; status: "answered"; answeredAt: number }> {
  const answer = String(answerRaw ?? "").trim();
  if (answer.length < 4 || answer.length > 2000) {
    throw new WizardError(400, "答复需填写 4–2000 个字");
  }
  if (nonSubstantiveAttestation !== true) {
    throw new WizardError(400, "答复前必须确认不改变采购范围、供应商资格和评标办法");
  }
  const now = Math.floor(Date.now() / 1000);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT q.id, q.project_id, q.question, q.status AS question_status,
              q.version_no, q.supplier_id, q.user_id AS question_user_id,
              p.status AS project_status, p.method, n.deadline_at AS quote_deadline_at, p.reference,
              a.main_user_id,
              (SELECT t.status FROM procurement_tenders t
                WHERE t.project_id = p.id ORDER BY t.id DESC LIMIT 1) AS tender_status
         FROM procurement_questions q
         JOIN procurement_projects p ON p.id = q.project_id
         LEFT JOIN notice n ON n.id = p.notice_pk
         JOIN partner_accounts a ON a.id = p.partner_account_id
        WHERE q.id = ? AND p.source_type = 'partner_agent' AND p.partner_account_id = ?
        FOR UPDATE`,
      [questionId, accountId],
    );
    const row = (rows as DbRow[])[0];
    if (!row) {
      await conn.rollback();
      throw new WizardError(403, "无权答复该问题");
    }
    if (
      s(row.question_status) !== "pending"
      || s(row.project_status) !== "published"
      || s(row.method) !== "rfq"
      || s(row.tender_status) !== "published"
      || !row.quote_deadline_at
      || Number(row.quote_deadline_at) <= now
    ) {
      await conn.rollback();
      throw new WizardError(409, "该问题已答复，或报价已截止、需求不在可答复状态");
    }
    await conn.query(
      `UPDATE procurement_questions
          SET status = 'answered', answer = ?, answered_by = ?, answered_at = ?,
              non_substantive_attestation = 1, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [answer, Number(row.main_user_id ?? accountId), now, now, questionId],
    );
    await conn.query(
      `INSERT INTO procurement_events
         (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, ?, 'partner', ?, 'question_answered', ?, ?)`,
      [
        Number(row.project_id),
        Number(row.version_no),
        accountId,
        JSON.stringify({ questionId, nonSubstantiveAttestation: true }),
        now,
      ],
    );
    await conn.commit();
    const questionUserId = Number(row.question_user_id ?? 0);
    if (questionUserId > 0) {
      await notifyUser(getPool(), questionUserId, {
        type: "procurement.question_answered",
        link: `/rfq/${Number(row.project_id)}#qa`,
        refId: Number(row.project_id),
        payload: {
          reference: s(row.reference),
          questionId,
        },
        dedupeKey: `procurement.question_answered:${questionId}`,
      });
    }
    return { id: questionId, status: "answered", answeredAt: now };
  } catch (err) {
    if (!(err instanceof WizardError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function saveWizardMethodDecision(
  accountId: number,
  projectId: number,
  body: Record<string, unknown>,
): Promise<void> {
  const project = await getOwnedWizardProject(accountId, projectId);
  if (!project) throw new WizardError(403, "无权操作该需求");
  if (project.status !== "draft" && project.status !== "need_info") throw new WizardError(409, "当前状态不可调整采购方式");
  const buyerMethod = String(body.buyerMethod ?? body.method ?? "").trim().toLowerCase();
  if (buyerMethod !== "rfq") throw new WizardError(400, "当前只开放 RFQ 询价采购");
  const inputs = (body.inputs && typeof body.inputs === "object" ? body.inputs : {}) as Record<string, unknown>;
  const rec = recommendMethodV2(inputs as never);
  const buyerNote = body.buyerNote == null ? null : String(body.buyerNote).trim() || null;
  // v0.1 只开放 RFQ；推荐引擎仅作信息展示，不阻断 RFQ。
  const at = Math.floor(Date.now() / 1000);
  await getPool().query(
    `INSERT INTO method_decisions
       (project_id, version_no, inputs, recommended_method, reason_keys, missing_keys,
        buyer_method, buyer_note, decided_by, decided_at, engine_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rules-v2', ?, ?)
     ON DUPLICATE KEY UPDATE
       inputs = VALUES(inputs), recommended_method = VALUES(recommended_method),
       reason_keys = VALUES(reason_keys), missing_keys = VALUES(missing_keys),
       buyer_method = VALUES(buyer_method), buyer_note = VALUES(buyer_note),
       decided_by = VALUES(decided_by), decided_at = VALUES(decided_at),
       review_result = NULL, review_method = NULL, reviewer = NULL, updated_at = VALUES(updated_at)`,
    [
      projectId, Number(project.version_no), JSON.stringify(inputs), rec.method,
      JSON.stringify(rec.reasonKeys), JSON.stringify(rec.missingKeys), buyerMethod,
      buyerNote, accountId, at, at, at,
    ],
  );
  await getPool().query("UPDATE procurement_projects SET method = ?, updated_at = ? WHERE id = ?", [
    buyerMethod, at, projectId,
  ]);
}

export async function saveWizardTenderConfig(
  accountId: number,
  projectId: number,
  body: Record<string, unknown>,
): Promise<void> {
  const project = await getOwnedWizardProject(accountId, projectId);
  if (!project) throw new WizardError(403, "无权操作该需求");
  if (project.status !== "draft" && project.status !== "need_info") throw new WizardError(409, "当前状态不可调整采购规则");
  const at = Math.floor(Date.now() / 1000);
  const publishMode = String(body.publishMode ?? "public");
  if (publishMode !== "public") throw new WizardError(400, "当前仅开放公开询价");
  const evalTemplate = body.evalTemplate == null ? null : JSON.stringify(body.evalTemplate);
  await getPool().query(
    `INSERT INTO procurement_tender_configs
       (project_id, version_no, publish_mode, award_method, qa_deadline_at, envelope_policy,
        eval_template, lta_base_method, confirmed_by, confirmed_at, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, 'none', ?, NULL, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       publish_mode = VALUES(publish_mode), qa_deadline_at = VALUES(qa_deadline_at),
       eval_template = VALUES(eval_template), confirmed_by = VALUES(confirmed_by),
       confirmed_at = VALUES(confirmed_at), updated_at = VALUES(updated_at)`,
    [
      projectId, Number(project.version_no), publishMode,
      body.qaDeadlineAt == null ? null : Number(body.qaDeadlineAt),
      evalTemplate, accountId, at, at, at,
    ],
  );
}

const ATTACHMENT_TYPES = [
  "application/pdf", "image/jpeg", "image/png", "image/webp", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
];

export async function addWizardAttachment(
  accountId: number,
  projectId: number,
  input: { filename: string; contentType: string; buffer: Buffer; kind: string; lotNo: string | null },
): Promise<{ id: number; fileUrl: string }> {
  const project = await getOwnedWizardProject(accountId, projectId);
  if (!project) throw new WizardError(403, "无权操作该需求");
  if (project.status !== "draft" && project.status !== "need_info") throw new WizardError(409, "当前状态不可上传附件");
  if (!ATTACHMENT_TYPES.includes(input.contentType)) throw new WizardError(400, "不支持的文件格式（pdf/图片/office/zip）");
  if (input.buffer.length > 20 * 1024 * 1024) throw new WizardError(400, "文件大小不能超过 20MB");
  const ext = input.filename.includes(".") ? input.filename.slice(input.filename.lastIndexOf(".") + 1).toLowerCase() : "bin";
  const fileKey = `attach_${projectId}_${accountId}_${Date.now()}.${ext}`;
  const fileHash = crypto.createHash("sha256").update(input.buffer).digest("hex");
  const now = Math.floor(Date.now() / 1000);
  await getPool().query(
    `INSERT INTO upload_files (filename, content, content_type, size_bytes, uploaded_by)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE content = VALUES(content), content_type = VALUES(content_type),
       size_bytes = VALUES(size_bytes), uploaded_by = VALUES(uploaded_by)`,
    [fileKey, input.buffer, input.contentType, input.buffer.length, accountId],
  );
  const [ins] = await getPool().query<ResultSetHeader>(
    `INSERT INTO procurement_attachments
       (project_id, version_no, kind, filename, file_key, file_hash, size_bytes, uploaded_by, uploaded_at, lot_no)
     VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      projectId, input.kind || "requirement", input.filename, fileKey, fileHash,
      input.buffer.length, accountId, now, input.lotNo || null,
    ],
  );
  await syncProjectNoticeDraft(getPool(), projectId, now).catch((err) => {
    console.warn("[procurement] 代理需求附件 notice 草稿同步失败:", (err as Error).message);
  });
  return { id: Number(ins.insertId), fileUrl: `/api/partner/procurement/attachment-files/${encodeURIComponent(fileKey)}` };
}

/** 删除草稿期附件（version_no=0）；已冻结版本不可删除。 */
export async function deleteWizardAttachment(
  accountId: number,
  projectId: number,
  attachmentId: number,
): Promise<{ id: number; removed: true } | null> {
  const project = await getOwnedWizardProject(accountId, projectId);
  if (!project) throw new WizardError(403, "无权操作该需求");
  if (project.status !== "draft" && project.status !== "need_info") {
    throw new WizardError(409, "当前状态不可删除附件");
  }
  const [result] = await getPool().query<ResultSetHeader>(
    "DELETE FROM procurement_attachments WHERE id = ? AND project_id = ? AND version_no = 0",
    [attachmentId, projectId],
  );
  if (Number(result.affectedRows ?? 0) === 0) return null;
  await syncProjectNoticeDraft(getPool(), projectId, Math.floor(Date.now() / 1000)).catch((err) => {
    console.warn("[procurement] 删除代理需求附件后 notice 同步失败:", (err as Error).message);
  });
  return { id: attachmentId, removed: true };
}

export async function getWizardAttachment(accountId: number, fileKey: string): Promise<{
  buffer: Buffer;
  contentType: string;
} | null> {
  const [rows] = await getPool().query(
    `SELECT a.version_no, a.filename, a.file_key, a.file_hash, a.size_bytes,
            a.uploaded_by, a.uploaded_at, a.lot_no, a.project_id, a.kind, a.id,
            p.partner_account_id, p.source_type
       FROM procurement_attachments a
       JOIN procurement_projects p ON p.id = a.project_id
      WHERE a.file_key = ? AND p.source_type = 'partner_agent' AND p.partner_account_id = ?
      LIMIT 1`,
    [fileKey, accountId],
  );
  if ((rows as DbRow[]).length === 0) return null;
  const [files] = await getPool().query(
    "SELECT content, content_type FROM upload_files WHERE filename = ? LIMIT 1",
    [fileKey],
  );
  const file = (files as DbRow[])[0];
  if (!file?.content) return null;
  return { buffer: file.content as Buffer, contentType: s(file.content_type) || "application/octet-stream" };
}

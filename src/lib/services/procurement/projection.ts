/**
 * 采购需求 → 公告聚合成文（新发布域）
 * @module lib/services/procurement/projection
 *
 * @description 平台 RFQ 投影：只写新主表 `notice`，不再写 `bid_notices` / `notice_public`。
 *              平台单的标题/正文按中文整理写 title_zh/content_zh；标包、品目、
 *              资格要求和答疑时间直接写入对应 notice 子表，让平台公告与采集公告
 *              使用同一套阅读、检索和匹配结构。
 */
import type { Pool } from "mysql2/promise";
import { createHash } from "node:crypto";
import type { ProjectRow } from "./projects";
import { purgeNoticeSearch } from "@/lib/services/search-visibility/purge";
import { backboneNodeLevel } from "@/lib/services/commodity/backbone-path";

const SHANGHAI_OFFSET_SEC = 8 * 3600;

/** 秒 → Asia/Shanghai 的 yyyy-MM-dd（服务表 published_date/deadline 都是短日期串） */
export function formatShanghaiDate(sec: number | null | undefined): string | null {
  if (!sec) return null;
  const d = new Date((sec + SHANGHAI_OFFSET_SEC) * 1000);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface ProjectionSource {
  projectId: number;
  noticePk: number | null;
  reference: string;
  buyerOrgName: string;
  buyerUserId: number | null;
  row: ProjectRow;
  description: string;
  /** 需求附件：投影到 notice_doc，公告详情/文件页可见 */
  attachments?: Array<{
    filename: string;
    file_key: string;
    file_hash: string;
    size_bytes: number;
  }>;
}

/** 采购方式 → 公告类型码（与 notice-type 的归一码一致；LTA 不投影为标讯） */
const NOTICE_TYPE_BY_METHOD: Record<string, string> = {
  rfq: "RFQ",
  itb: "ITB",
  rfp: "RFP",
  eoi: "EOI",
};

export function noticeTypeForMethod(method: string | null | undefined): string {
  const key = String(method ?? "").trim().toLowerCase();
  const code = NOTICE_TYPE_BY_METHOD[key];
  // 方式 → 类型码必须显式命中：lta 不投影为标讯（既定口径），未知方式一律拒绝而非回退 RFQ
  //（P0 旧实现缺省回退 "RFQ"，会把 lta/脏值静默投影成询价公告 —— 守护与检索面双重失真）
  if (!code) throw new Error(`PROCUREMENT_METHOD_NOT_PROJECTABLE: ${String(method)}`);
  return code;
}

/**
 * 公告正文：只采用用户填写的采购背景。
 * 品目清单属于 notice_item，不再拼回正文，避免公告与子表重复。
 */
export function buildPublicDescription(
  row: ProjectRow,
  _items: Array<{ name_zh: string; spec: string | null; quantity: string | number | null; qty_unit: string }>,
): string {
  return String(row.background ?? "").trim() || String(row.title_zh ?? "");
}

const NOTICE_TYPE_TO_NUM: Record<string, number> = {
  ITB: 1, RESTRICTED: 2, RFQ: 3, RFP: 4, RFI: 5, EOI: 6, PQ: 7,
  COMPETITIVE: 8, DIRECT_CONTRACTING: 9, FRAMEWORK: 10, AUCTION: 11,
  DESIGN_CONTEST: 12, OTHER: 13,
};

function countryIso(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  if (s.toLowerCase() === "china") return "CN";
  return null;
}

function textOf(raw: unknown): string {
  return raw == null ? "" : String(raw).trim();
}

function objectCategory(raw: unknown): number | null {
  const value = textOf(raw).toLowerCase();
  if (!value) return null;
  if (value.includes("goods") || value.includes("货物")) return 1;
  if (value.includes("works") || value.includes("工程")) return 2;
  if (value.includes("service") || value.includes("服务")) return 3;
  return 4;
}

function jsonObject(raw: unknown): Record<string, unknown> {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function certificationTexts(raw: unknown): string[] {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      return textOf(record.name) || textOf(record.title) || textOf(record.label);
    })
    .filter(Boolean);
}

/** 平台投影行 → notice 字段（平台单没有外部原文，标题/正文都按中文整理写） */
function noticeValues(src: ProjectionSource, publishedAtSec: number, published = true): Record<string, unknown> {
  const row = src.row;
  const budgetPublic = Number(row.budget_public) === 1 && row.budget_amount != null;
  const description = src.description;
  const deadline = row.quote_deadline_at ? Number(row.quote_deadline_at) : null;
  // `first_fetched_at` = 首次入库时刻，不取发布时间：与采集器
  // （data_collection/pipeline/projection.py）保持同一口径，供 /api/notices/stats
  // 的 todayNew 直接 COUNT。发布时间仍走 `published_at`。
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    source_notice_id: String(src.reference).slice(0, 100),
    source_url: "",
    title_orig: String(row.title_zh ?? "").slice(0, 500),
    title_zh: String(row.title_zh ?? "").slice(0, 500),
    content_orig: description,
    content_zh: description,
    published_at: published ? publishedAtSec : null,
    published_precision: 0,
    deadline_at: deadline,
    deadline_precision: 0,
    deadline_state: deadline ? 1 : 0,
    deadline_type: 1,
    country_code: countryIso(row.delivery_country),
    buyer_id: src.buyerUserId ?? null,
    buyer_name_raw: src.buyerOrgName,
    buyer_name_zh: src.buyerOrgName,
    buyer_reference: textOf(row.internal_project_no) || src.reference,
    title_en: textOf(row.title_en) || null,
    language: "zh",
    notice_kind: 2,
    procurement_type: NOTICE_TYPE_TO_NUM[noticeTypeForMethod(row.method)] ?? 0,
    procurement_category: objectCategory(row.object_types),
    platform_id: 0,
    amount_value: budgetPublic ? String(row.budget_amount) : null,
    amount_currency: budgetPublic ? row.budget_currency : null,
    amount_type: budgetPublic ? 1 : 0,
    amount_state: budgetPublic ? 1 : 0,
    amount_source: budgetPublic ? 1 : 0,
    timezone: "Asia/Shanghai",
    deadline_timezone: "Asia/Shanghai",
    timezone_source: 1,
    incoterm: textOf(row.incoterm) || null,
    payment_terms: textOf(row.payment_terms) || null,
    lifecycle: published ? 1 : 0,
    visibility: 1,
    entry_source: 2,
    // 平台采购需求只有审核通过并进入发布链路才会调用本投影；此时平台公告状态=已发布(2)。
    // 后台有效公告口径要求 entry_source=2 的行必须是 rfq_status=2，漏写会被误判为未发布。
    rfq_status: published ? 2 : 1,
    first_fetched_at: nowSec,
    last_fetched_at: nowSec,
  };
}

const NOTICE_COLS = [
  "source_notice_id", "source_url", "title_orig", "title_zh", "content_orig", "content_zh",
  "published_at", "published_precision", "deadline_at", "deadline_precision",
  "deadline_state", "deadline_type", "country_code", "buyer_id",
  "buyer_name_raw", "buyer_name_zh", "procurement_type", "platform_id",
  "amount_value", "amount_currency", "lifecycle", "visibility", "entry_source",
  "buyer_reference", "title_en", "language", "notice_kind", "procurement_category",
  "amount_type", "amount_state", "amount_source", "timezone", "deadline_timezone",
  "timezone_source", "incoterm", "payment_terms", "rfq_status",
  "first_fetched_at", "last_fetched_at",
] as const;

const NOTICE_UPDATE_COLS = NOTICE_COLS.filter(
  (c) => c !== "first_fetched_at",
);

/** 解析 notice.id；不存在返回 0。 */
async function resolveNoticeId(db: Pool, pk: number | null): Promise<number> {
  if (!pk) return 0;
  const [byId] = (await db.query("SELECT id FROM notice WHERE id = ?", [pk])) as unknown as [Array<{ id: number }>, unknown];
  return Number(byId[0]?.id ?? 0);
}

const PLATFORM_NOTICE_PROMPT = "platform-rfq-v1";

const RFQ_EXTENSION_COLS = [
  "purpose", "internal_project_no", "object_types", "method", "budget_amount", "budget_currency", "budget_public",
  "delivery_country", "delivery_city", "delivery_address", "deadline_date",
  "install_needs", "logistics_note", "guarantees", "supplier_quals",
  "supplier_confirm_date", "contract_date", "compliance", "authorize_publish",
  "contact_disclosure", "primary_ugt_code", "usage_env", "incoterm_version",
  "batch_delivery", "batch_note", "funding_source", "contracting_mode", "qty_tolerance",
  "cert_requirements", "delivery_country_code", "incoterm_place", "guarantee_config",
  "supplier_type", "allow_partial_bid", "max_award_lots", "max_price_amount", "other_notes",
] as const;

const RFQ_EXTENSION_DEFAULTS: Partial<Record<(typeof RFQ_EXTENSION_COLS)[number], unknown>> = {
  purpose: "real",
  object_types: "goods",
  method: "rfq",
  budget_currency: "CNY",
  budget_public: 0,
  authorize_publish: 0,
  contact_disclosure: "none",
  batch_delivery: 0,
  supplier_type: "any",
  allow_partial_bid: 1,
};

/** 采购配置先落到 notice 的 1:1 扩展表；公告公开字段仍在 notice 主表/子表。 */
async function syncNoticeRfqExtension(
  db: Pool,
  noticeId: number,
  row: ProjectRow,
  at: number,
): Promise<void> {
  const values = RFQ_EXTENSION_COLS.map((col) => {
    const value = row[col as keyof ProjectRow];
    if (value == null) return RFQ_EXTENSION_DEFAULTS[col] ?? null;
    return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
  });
  const assignments = RFQ_EXTENSION_COLS.map((col) => `${col} = VALUES(${col})`).join(", ");
  await db.query(
    `INSERT INTO notice_rfq (notice_id, ${RFQ_EXTENSION_COLS.join(", ")}, created_at, updated_at)
     VALUES (?, ${RFQ_EXTENSION_COLS.map(() => "?").join(", ")}, ?, ?)
     ON DUPLICATE KEY UPDATE ${assignments}, updated_at = VALUES(updated_at)`,
    [noticeId, ...values, at, at],
  );
}

interface PlatformNoticeItem {
  lot_no?: string | null;
  name_zh?: string | null;
  name_en?: string | null;
  spec?: string | null;
  quantity?: string | number | null;
  qty_unit?: string | null;
  ugt_code?: string | null;
  attributes?: unknown;
}

interface PlatformNoticeLot {
  lot_no?: string | null;
  title?: string | null;
  scope_note?: string | null;
  qualification_requirements?: string | null;
  technical_requirements?: string | null;
  acceptance_method?: string | null;
  warranty_terms?: string | null;
  delivery_days?: number | null;
  delivery_note?: string | null;
  award_method?: string | null;
  award_note?: string | null;
}

/**
 * 平台公告的结构化批次。
 *
 * 采集公告依靠 notice_extract 批次区分「当前生效版本」；平台公告沿用它承载
 * 当前版本，extract 不表示 AI 抽取，而只是公告子表的结构化快照批次。
 */
async function syncNoticeChildren(
  db: Pool,
  noticeId: number,
  src: ProjectionSource,
  publishedAtSec: number,
): Promise<void> {
  const row = src.row;
  const versionNo = Number(row.version_no ?? 0);
  const [itemResult, lotResult, configResult, revisionResult] = await Promise.all([
    db.query(
      `SELECT i.name_zh, i.name_en, i.spec, i.quantity, i.qty_unit, i.ugt_code, i.attributes,
              l.lot_no
         FROM procurement_items i
         LEFT JOIN procurement_lots l ON l.id = i.lot_id
        WHERE i.project_id = ?
        ORDER BY l.lot_no, i.line_no`, [src.projectId],
    ),
    db.query(
      `SELECT lot_no, title, scope_note, qualification_requirements, technical_requirements,
              acceptance_method, warranty_terms, delivery_days, delivery_note, award_method, award_note
         FROM procurement_lots WHERE project_id = ? ORDER BY lot_no`,
      [src.projectId],
    ),
    db.query(
      "SELECT qa_deadline_at FROM procurement_tender_configs WHERE project_id = ? AND version_no = ? LIMIT 1",
      [src.projectId, versionNo],
    ),
    db.query(
      "SELECT content_hash FROM procurement_revisions WHERE project_id = ? AND version_no = ? LIMIT 1",
      [src.projectId, versionNo],
    ),
  ]);
  const items = (itemResult[0] ?? []) as PlatformNoticeItem[];
  const lots = (lotResult[0] ?? []) as PlatformNoticeLot[];
  const qaDeadlineAt = Number((configResult[0] as Array<{ qa_deadline_at?: number | null }> | undefined)?.[0]?.qa_deadline_at ?? 0);
  const revisionHash = textOf((revisionResult[0] as Array<{ content_hash?: string }> | undefined)?.[0]?.content_hash);
  const inputHash = revisionHash || createHash("sha256").update(JSON.stringify({
    reference: src.reference,
    versionNo,
    description: src.description,
    items,
    lots,
    attachments: (src.attachments ?? []).map((a) => a.file_hash),
  }), "utf8").digest("hex");

  const [existingResult] = await db.query(
    `SELECT id FROM notice_extract
      WHERE notice_id = ? AND prompt_version = ? AND input_hash = ? LIMIT 1`,
    [noticeId, PLATFORM_NOTICE_PROMPT, inputHash],
  );
  let extractId = Number((existingResult as Array<{ id?: number }> | undefined)?.[0]?.id ?? 0);
  if (!extractId) {
    const [insertResult] = await db.query(
      `INSERT INTO notice_extract
         (notice_id, prompt_version, input_hash, status, operator, model, created_at, confirmed_at,
          incoterm, payment_terms, source_chars, attachments_used)
       VALUES (?, ?, ?, 2, 'platform', 'platform', ?, ?, ?, ?, ?, ?)`,
      [
        noticeId, PLATFORM_NOTICE_PROMPT, inputHash, publishedAtSec, publishedAtSec,
        textOf(row.incoterm) || null,
        textOf(row.payment_terms) || null,
        src.description.length,
        JSON.stringify((src.attachments ?? []).map((a) => a.filename)),
      ],
    );
    extractId = Number((insertResult as { insertId?: number } | undefined)?.insertId ?? 0);
  }
  if (!extractId) return;

  await db.query("UPDATE notice SET active_extract_id = ? WHERE id = ?", [extractId, noticeId]);
  await db.query("DELETE FROM notice_item WHERE extract_id = ?", [extractId]);
  await db.query("DELETE FROM notice_requirement WHERE extract_id = ?", [extractId]);

  const itemRows = items
    .filter((item) => textOf(item.name_zh))
    .map((item, index) => {
      const specs = jsonObject(item.attributes);
      const spec = textOf(item.spec);
      if (spec && !specs["规格"]) specs["规格"] = spec;
      return [
        extractId,
        noticeId,
        textOf(item.lot_no) || null,
        index + 1,
        textOf(item.name_zh).slice(0, 255),
        textOf(item.name_en).slice(0, 255) || null,
        item.quantity == null || item.quantity === "" ? null : item.quantity,
        textOf(item.qty_unit).slice(0, 30) || null,
        Object.keys(specs).length ? JSON.stringify(specs) : null,
        textOf(item.ugt_code).slice(0, 32) || null,
        1,
        2,
        null,
      ];
    });
  if (itemRows.length) {
    await db.query(
      `INSERT INTO notice_item
         (extract_id, notice_id, lot_no, seq, name_zh, name_en, quantity, unit, specs,
          ugt_code, confidence, source, raw_text)
       VALUES ?`,
      [itemRows],
    );
  }

  const requirements: Array<[number, number, number, string, string, number, number]> = [];
  const addRequirement = (type: number, title: string, raw: string) => {
    const body = raw.trim();
    if (!body) return;
    requirements.push([type, 1, 1, title.slice(0, 255), body, 1, 2]);
  };
  addRequirement(14, "供应商资格要求", textOf(row.supplier_quals));
  addRequirement(7, "使用环境/工况", textOf(row.usage_env));
  addRequirement(8, "付款条件", textOf(row.payment_terms));
  addRequirement(8, "贸易术语", textOf(row.incoterm));
  const maxPrice = textOf(row.max_price_amount);
  if (maxPrice) addRequirement(8, "最高限价", `${textOf(row.budget_currency)} ${maxPrice}`.trim());
  addRequirement(9, "交付地点", [
    textOf(row.delivery_country), textOf(row.delivery_city), textOf(row.delivery_address),
  ].filter(Boolean).join(" / "));
  addRequirement(9, "安装/培训要求", textOf(row.install_needs));
  addRequirement(9, "物流与清关要求", textOf(row.logistics_note));
  addRequirement(9, "分批交付说明", textOf(row.batch_note));
  addRequirement(11, "保证金要求", textOf(row.guarantees));
  addRequirement(8, "资金来源", textOf(row.funding_source));
  addRequirement(8, "质量公差", textOf(row.qty_tolerance));
  addRequirement(14, "其他补充事宜", textOf(row.other_notes));
  for (const lot of lots) {
    const lotNo = textOf(lot.lot_no);
    const prefix = lotNo ? `标包 ${lotNo}：` : "";
    addRequirement(14, `${prefix}采购范围`, textOf(lot.scope_note));
    addRequirement(1, `${prefix}资格要求`, textOf(lot.qualification_requirements));
    addRequirement(7, `${prefix}技术要求`, textOf(lot.technical_requirements));
    addRequirement(14, `${prefix}验收要求`, textOf(lot.acceptance_method));
    addRequirement(12, `${prefix}质保要求`, textOf(lot.warranty_terms));
    addRequirement(9, `${prefix}交付期限`, lot.delivery_days == null ? "" : `${lot.delivery_days} 天`);
    addRequirement(9, `${prefix}交付要求`, textOf(lot.delivery_note));
    addRequirement(8, `${prefix}评审规则`, textOf(lot.award_method));
    addRequirement(8, `${prefix}评审说明`, textOf(lot.award_note));
  }
  for (const cert of certificationTexts(row.cert_requirements)) {
    addRequirement(1, `资质要求：${cert}`, cert);
  }
  if (requirements.length) {
    await db.query(
      `INSERT INTO notice_requirement
         (extract_id, notice_id, seq, type, importance, is_gate, title, raw_text, confidence, source)
       VALUES ?`,
      [requirements.map((req, index) => [extractId, noticeId, index + 1, ...req])],
    );
  }

  await db.query("DELETE FROM notice_lot WHERE notice_id = ?", [noticeId]);
  const lotRows = lots
    .filter((lot) => textOf(lot.lot_no))
    .map((lot) => [noticeId, textOf(lot.lot_no).slice(0, 50), textOf(lot.title).slice(0, 500) || null]);
  if (lotRows.length) {
    await db.query("INSERT INTO notice_lot (notice_id, lot_no, lot_name) VALUES ?", [lotRows]);
  }

  await db.query("DELETE FROM notice_ugt_label WHERE notice_id = ?", [noticeId]);
  const ugtLabels = new Map<string, boolean>();
  const primaryUgt = textOf(row.primary_ugt_code);
  if (primaryUgt) ugtLabels.set(primaryUgt, true);
  for (const item of items) {
    const code = textOf(item.ugt_code);
    if (code && !ugtLabels.has(code)) ugtLabels.set(code, false);
  }
  if (ugtLabels.size) {
    await db.query(
      `INSERT INTO notice_ugt_label
         (notice_id, code, level, confidence, method, is_primary, title_source)
       VALUES ?`,
      [[...ugtLabels.entries()].map(([code, primary]) => [
        noticeId, code.slice(0, 16), backboneNodeLevel(code), 1, "platform", primary ? 1 : 0, "zh",
      ])],
    );
  }

  await db.query("DELETE FROM notice_time_point WHERE notice_id = ?", [noticeId]);
  const timePoints: unknown[][] = [];
  if (qaDeadlineAt > 0) {
    timePoints.push([noticeId, 1, 1, qaDeadlineAt, "Asia/Shanghai", 0, 2, "答疑截止"]);
  }
  const deadlineAt = Number(row.quote_deadline_at ?? 0);
  if (deadlineAt > 0) {
    timePoints.push([noticeId, 4, 1, deadlineAt, "Asia/Shanghai", 0, 2, "报价开启"]);
  }
  if (timePoints.length) {
    await db.query(
      `INSERT INTO notice_time_point
         (notice_id, kind, seq, at, timezone, \`precision\`, source, label)
       VALUES ?`,
      [timePoints],
    );
  }
}

/** 写入/更新平台 notice 聚合，返回 notice.id。published=false 时只更新待发布草稿。 */
async function writeNoticeAggregate(
  db: Pool,
  src: ProjectionSource,
  publishedAtSec: number,
  published: boolean,
): Promise<number> {
  const values = noticeValues(src, publishedAtSec, published);
  let noticeId = await resolveNoticeId(db, src.noticePk);

  if (noticeId > 0) {
    const sets = NOTICE_UPDATE_COLS.map((c) => `\`${c}\` = ?`);
    const params = NOTICE_UPDATE_COLS.map((c) => values[c] ?? null);
    params.push(noticeId);
    await db.query(`UPDATE notice SET ${sets.join(", ")} WHERE id = ?`, params);
  } else {
    const cols = [...NOTICE_COLS];
    const [result] = await db.query(
      `INSERT INTO notice (${cols.map((c) => `\`${c}\``).join(", ")})
       VALUES (${cols.map(() => "?").join(", ")})`,
      cols.map((c) => values[c] ?? null),
    );
    noticeId = Number((result as { insertId?: number }).insertId ?? 0);
  }

  // 需求附件投影为 notice_doc：公告详情/文件页直接可下载
  await db.query("DELETE FROM notice_doc WHERE notice_id = ? AND kind = 1", [noticeId]);
  const attachments = src.attachments ?? [];
  if (attachments.length > 0) {
    await db.query(
      `INSERT INTO notice_doc
         (notice_id, seq, kind, name, source_url, mime, size_bytes, content_hash, text_status, fetched_at)
       VALUES ?`,
      [attachments.slice(0, 100).map((a, i) => [
        noticeId,
        i,
        1,
        a.filename.slice(0, 500),
        `/api/procurement/attachment-files/${a.file_key}`,
        null,
        a.size_bytes,
        a.file_hash,
        1,
        publishedAtSec,
      ])],
    );
  }
  await syncNoticeChildren(db, noticeId, src, publishedAtSec);
  await syncNoticeRfqExtension(db, noticeId, src.row, publishedAtSec);
  return noticeId;
}

/** 发布落库入口（确认发布 / 历史审核直发路径共用）。 */
export async function upsertProjection(
  db: Pool,
  src: ProjectionSource,
  publishedAtSec: number,
): Promise<number> {
  return writeNoticeAggregate(db, src, publishedAtSec, true);
}

/**
 * 草稿编辑后，把当前 RFQ 内容直接写入同一 notice 聚合。
 * 仍处于 lifecycle=0 / rfq_status=1，不会进入公开列表。
 */
export async function syncProjectNoticeDraft(
  db: Pool,
  projectId: number,
  at: number,
): Promise<number | null> {
  const [projectResult] = await db.query(
    "SELECT * FROM procurement_projects WHERE id = ? LIMIT 1",
    [projectId],
  );
  const row = (projectResult as ProjectRow[] | undefined)?.[0];
  const noticePk = Number(row?.notice_pk ?? 0);
  if (!row || !noticePk) return null;
  const [buyerResult] = await db.query(
    "SELECT org_name, user_id FROM procurement_buyers WHERE id = ? LIMIT 1",
    [row.buyer_id],
  );
  const buyer = (buyerResult as Array<{ org_name?: string; user_id?: number }> | undefined)?.[0];
  const [attachmentResult] = await db.query(
    `SELECT filename, file_key, file_hash, size_bytes
       FROM procurement_attachments
      WHERE project_id = ? AND version_no = ?
      ORDER BY id`,
    [projectId, Number(row.version_no ?? 0)],
  );
  const noticeId = await writeNoticeAggregate(db, {
    projectId,
    noticePk,
    reference: String(row.reference),
    buyerOrgName: String(buyer?.org_name ?? ""),
    buyerUserId: buyer?.user_id == null ? null : Number(buyer.user_id),
    row,
    description: buildPublicDescription(row, []),
    attachments: (attachmentResult as Array<{
      filename: string; file_key: string; file_hash: string; size_bytes: number;
    }> | undefined) ?? [],
  }, at, false);
  if (noticeId && noticeId !== noticePk) {
    await db.query("UPDATE procurement_projects SET notice_pk = ? WHERE id = ?", [noticeId, projectId]);
  }
  return noticeId || null;
}

/** 截止收标：保留公告页，按截止时间自然下架 */
export async function markProjectionClosed(db: Pool, noticePk: number, at: number): Promise<void> {
  const noticeId = await resolveNoticeId(db, noticePk);
  if (!noticeId) return;
  await db.query(
    "UPDATE notice SET deadline_at = ?, deadline_state = 1, last_fetched_at = ? WHERE id = ?",
    [at, at, noticeId],
  );
}

/** 关闭/撤回：软下架 notice，清理搜索侧与守护 */
export async function removeProjection(db: Pool, noticePk: number | null): Promise<void> {
  if (!noticePk) return;
  const noticeId = await resolveNoticeId(db, noticePk);
  if (noticeId > 0) {
    await db.query("UPDATE notice SET lifecycle = 0 WHERE id = ?", [noticeId]);
  }
  // 检索侧同步下架（索引文档 + 节点码倒排 + 缓存）
  await purgeNoticeSearch(db, [noticeId || noticePk]).catch((err: unknown) => {
    console.warn("[procurement] 搜索侧下架失败（继续）:", (err as Error).message);
  });
}

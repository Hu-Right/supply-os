import "server-only";
import crypto from "node:crypto";
import type { RowDataPacket, ResultSetHeader } from "mysql2";
import type {
  AccountSummary,
  BoardApplication,
  BoardApplicationStatus,
  BoardSummary,
  Capability,
  ChannelRegistration,
  ChannelRegistrationsResponse,
  ChannelStats,
  ChannelSummary,
  ChannelTrendBucket,
  DemandDetail,
  DemandSummary,
  Me,
  RegistrationFilter,
} from "@/partner/lib/types";
import { addDaysISO, displayDemandStatus, todayISO } from "@/partner/lib/format";
import { getPool } from "./db";
import { mapAccountRow } from "./auth";

async function rows<T extends RowDataPacket>(sql: string, params: unknown[] = []): Promise<T[]> {
  const [result] = await getPool().query<T[]>(sql, params);
  return result;
}

interface AccountRow extends RowDataPacket {
  id: number;
  name: string;
  email: string | null;
  phone: string;
  initials: string;
  org: string;
}

export async function getAccountById(id: number): Promise<AccountSummary | null> {
  const r = await rows<AccountRow>(
    "SELECT id, name, email, phone, initials, org FROM partner_accounts WHERE id = ? AND status = 'active' LIMIT 1",
    [id]
  );
  return r[0] ? mapAccountRow(r[0]) : null;
}

export async function getAccountByPhone(phone: string): Promise<AccountSummary | null> {
  const r = await rows<AccountRow>(
    "SELECT id, name, email, phone, initials, org FROM partner_accounts WHERE phone = ? AND status = 'active' LIMIT 1",
    [phone]
  );
  return r[0] ? mapAccountRow(r[0]) : null;
}

/** 新入驻方自助注册：只建登录账号（没有任何权限），审核通过才会有板块发布权限。 */
export async function createPartnerAccount(input: {
  name: string;
  phone: string;
  org: string;
  email: string | null;
}): Promise<AccountSummary> {
  const initials = input.name.trim().slice(0, 1).toUpperCase();
  const [res] = await getPool().execute<ResultSetHeader>(
    "INSERT INTO partner_accounts (name, phone, email, initials, org, status) VALUES (?, ?, ?, ?, ?, 'active')",
    [input.name, input.phone, input.email, initials, input.org]
  );
  const account = await getAccountById(Number(res.insertId));
  if (!account) throw new Error("创建账号失败");
  return account;
}

/* ───────────────────────── grants / capabilities ───────────────────────── */

interface BoardRow extends RowDataPacket {
  id: string;
  code: string;
  name: string;
  country_code: string;
  country_name: string;
  scope_type: BoardSummary["scopeType"];
  industry_code: string | null;
  commodity_code: string | null;
  scope_name: string | null;
  status: string;
}

function toBoardSummary(r: BoardRow): BoardSummary {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    countryCode: r.country_code,
    countryName: r.country_name,
    scopeType: r.scope_type,
    industryCode: r.industry_code,
    commodityCode: r.commodity_code,
    scopeName: r.scope_name,
    status: r.status,
  };
}

/**
 * 渠道能力来源：新表 channel_partner_accounts 绑定既有 channel_partners。
 * 只返回绑定 active 且渠道商档案 is_active=1 的记录。
 * 渠道码永远由服务端按登录账号查出来，绝不接受前端传入的 code。
 */
export async function getChannelGrantForAccount(
  accountId: number
): Promise<{ code: string; since: string } | null> {
  const r = await rows<RowDataPacket & { invite_code: string; since: string }>(
    `SELECT c.invite_code, DATE_FORMAT(c.created_at, '%Y-%m-%d') AS since
       FROM channel_partner_accounts b
       JOIN channel_partners c ON c.id = b.channel_partner_id
      WHERE b.account_id = ? AND b.status = 'active' AND c.is_active = 1
      ORDER BY c.created_at ASC
      LIMIT 1`,
    [accountId]
  );
  return r[0] ? { code: r[0].invite_code, since: r[0].since } : null;
}

export async function getBoardsForAccount(accountId: number): Promise<BoardSummary[]> {
  const r = await rows<BoardRow>(
    `SELECT b.id, b.code, b.name, b.country_code, b.country_name, b.scope_type,
            b.industry_code, b.commodity_code, b.scope_name, b.status
       FROM demand_boards b
       JOIN demand_board_grants g ON g.board_id = b.id AND g.account_id = ? AND g.status = 'active'
      WHERE b.status = 'active'
      ORDER BY b.created_at ASC, b.id ASC`,
    [accountId]
  );
  return r.map(toBoardSummary);
}

export async function getCapabilitiesForAccount(accountId: number): Promise<Capability[]> {
  const caps: Capability[] = [];
  const boards = await getBoardsForAccount(accountId);
  if (boards.length > 0) caps.push("publish");
  if (await getChannelGrantForAccount(accountId)) caps.push("channel");
  return caps;
}

export async function hasBoardAccess(accountId: number, boardId: string): Promise<boolean> {
  const r = await rows<RowDataPacket & { ok: number }>(
    `SELECT 1 AS ok
       FROM demand_board_grants g
       JOIN demand_boards b ON b.id = g.board_id
      WHERE g.account_id = ? AND g.board_id = ? AND g.status = 'active' AND b.status = 'active'
      LIMIT 1`,
    [accountId, boardId]
  );
  return r.length > 0;
}

export async function getMe(account: AccountSummary): Promise<Me> {
  const boards = await getBoardsForAccount(account.id);
  const channel = await getChannelGrantForAccount(account.id);
  const caps: Capability[] = [];
  if (boards.length > 0) caps.push("publish");
  if (channel) caps.push("channel");
  return { account, capabilities: caps, boards, channel: channel ? { code: channel.code } : null };
}

/* ───────────────────────── demands (empty until boards exist) ───────────────────────── */

interface DemandSummaryRow extends RowDataPacket {
  id: number;
  ref: string;
  board_id: string;
  board_name: string;
  title: string;
  category: string;
  buyer_name: string;
  status: DemandSummary["status"];
  close_reason: string | null;
  quote_deadline_at: number | null;
  deadline: string;
  updated_at: string;
}

export async function listDemandsForAccount(accountId: number): Promise<DemandSummary[]> {
  const r = await rows<DemandSummaryRow>(
    `SELECT p.id, p.reference AS ref, p.partner_board_id AS board_id, b.name AS board_name,
            p.title_zh AS title, COALESCE(cb.name_zh, cb.name_en, p.primary_ugt_code, '') AS category,
            COALESCE(p.buyer_name, '') AS buyer_name, p.status,
            p.close_reason, p.quote_deadline_at,
            COALESCE(DATE_FORMAT(FROM_UNIXTIME(p.quote_deadline_at), '%Y-%m-%d'), '') AS deadline,
            DATE_FORMAT(FROM_UNIXTIME(p.updated_at), '%Y-%m-%d') AS updated_at
       FROM procurement_projects_effective p
       JOIN demand_boards b ON b.id = p.partner_board_id AND b.status = 'active'
       JOIN demand_board_grants g ON g.board_id = p.partner_board_id AND g.account_id = ? AND g.status = 'active'
       LEFT JOIN commodity_backbone cb ON cb.code = p.primary_ugt_code
      WHERE p.source_type = 'partner_agent' AND p.partner_account_id = ?
      ORDER BY p.updated_at DESC, p.id DESC`,
    [accountId, accountId]
  );
  return r.map((x) => ({
    id: Number(x.id),
    ref: x.ref,
    boardId: x.board_id,
    boardName: x.board_name,
    title: x.title,
    category: x.category,
    buyerName: x.buyer_name,
    status: x.status,
    displayStatus: displayDemandStatus(x.status, x.close_reason, x.quote_deadline_at),
    closeReason: x.close_reason || "",
    deadline: x.deadline,
    updatedAt: x.updated_at,
  }));
}

interface DemandDetailRow extends RowDataPacket {
  id: number;
  ref: string;
  board_id: string;
  board_name: string;
  title: string;
  category: string;
  buyer_name: string;
  buyer_type: string;
  description: string;
  value_amount: string | number | null;
  currency: string;
  hide_budget: number;
  deadline: string;
  delivery: string;
  source_url: string;
  contact_email: string;
  notes: string | null;
  status: DemandDetail["status"];
  version_no: number;
  close_reason: string | null;
  quote_deadline_at: number | null;
  review_note: string;
  created_at: string;
  submitted_at: string | null;
  updated_at: string;
  published_at: string | null;
  duplicate_of_project_id: number | null;
  duplicate_of_ref: string | null;
  duplicate_of_title: string | null;
  duplicate_of_status: string | null;
}

export async function getDemandDetail(id: number, accountId: number): Promise<DemandDetail | null> {
  const r = await rows<DemandDetailRow>(
    `SELECT p.id, p.reference AS ref, p.partner_board_id AS board_id, b.name AS board_name,
            p.title_zh AS title, COALESCE(cb.name_zh, cb.name_en, p.primary_ugt_code, '') AS category,
            COALESCE(p.buyer_name, '') AS buyer_name, COALESCE(p.buyer_type, '其他') AS buyer_type,
            COALESCE(p.background, '') AS description, p.budget_amount AS value_amount,
            COALESCE(p.budget_currency, 'USD') AS currency, (p.budget_public = 0) AS hide_budget,
            COALESCE(p.delivery_address, '') AS delivery, COALESCE(p.source_url, '') AS source_url,
            COALESCE(p.contact_email, '') AS contact_email, '' AS notes, p.status, p.version_no,
            p.close_reason, p.quote_deadline_at,
            COALESCE(p.review_note, '') AS review_note,
            COALESCE(DATE_FORMAT(FROM_UNIXTIME(p.quote_deadline_at), '%Y-%m-%d'), '') AS deadline,
            DATE_FORMAT(FROM_UNIXTIME(p.updated_at), '%Y-%m-%d') AS updated_at,
            DATE_FORMAT(FROM_UNIXTIME(p.created_at), '%Y-%m-%d') AS created_at,
            COALESCE(DATE_FORMAT(FROM_UNIXTIME(p.submitted_at), '%Y-%m-%d'), '') AS submitted_at,
            COALESCE(DATE_FORMAT(FROM_UNIXTIME(p.published_at), '%Y-%m-%d'), '') AS published_at,
            p.duplicate_of_project_id,
            dup.reference AS duplicate_of_ref,
            dup.title_zh AS duplicate_of_title,
            dup.status AS duplicate_of_status
       FROM procurement_projects_effective p
       JOIN demand_boards b ON b.id = p.partner_board_id
       LEFT JOIN commodity_backbone cb ON cb.code = p.primary_ugt_code
       LEFT JOIN procurement_projects_effective dup ON dup.id = p.duplicate_of_project_id
       WHERE p.id = ? AND p.source_type = 'partner_agent' AND p.partner_account_id = ?`,
    [id, accountId]
  );
  const row = r[0];
  if (!row) return null;
  const questionRows = await rows<RowDataPacket & {
    id: number;
    question: string;
    status: "pending" | "answered";
    answer: string | null;
    created_at: number;
    answered_at: number | null;
  }>(
    `SELECT id, question, status, answer, created_at, answered_at
       FROM procurement_questions
      WHERE project_id = ? AND version_no = ?
      ORDER BY id DESC`,
    [id, row.version_no],
  );

  const events = await rows<RowDataPacket & { kind: string; payload: unknown; created_ts: number }>(
    "SELECT kind, payload, created_ts FROM procurement_events WHERE project_id = ? AND kind LIKE 'partner_%' ORDER BY id ASC",
    [id]
  );
  const timeline = events.map((e) => {
    let payload: { label?: string; tone?: string | null; note?: string | null } = {};
    try {
      payload = typeof e.payload === "string" ? JSON.parse(e.payload) : (e.payload as typeof payload) || {};
    } catch {
      payload = {};
    }
    return {
      label: payload.label || e.kind.replace("partner_", ""),
      at: new Date(Number(e.created_ts) * 1000).toISOString().slice(0, 10),
      tone: payload.tone ?? null,
      note: payload.note ?? null,
    };
  });

  return {
    id: Number(row.id),
    ref: row.ref,
    boardId: row.board_id,
    boardName: row.board_name,
    title: row.title,
    category: row.category,
    buyerName: row.buyer_name,
    status: row.status,
    displayStatus: displayDemandStatus(row.status, row.close_reason, row.quote_deadline_at),
    closeReason: row.close_reason || "",
    deadline: row.deadline,
    updatedAt: row.updated_at,
    description: row.description,
    buyerType: row.buyer_type,
    valueAmount: row.value_amount === null ? null : Number(row.value_amount),
    currency: row.currency,
    hideBudget: Boolean(row.hide_budget),
    delivery: row.delivery,
    sourceUrl: row.source_url,
    contactEmail: row.contact_email,
    notes: row.notes || "",
    reviewNote: row.review_note,
    createdAt: row.created_at,
    submittedAt: row.submitted_at,
    publishedAt: row.published_at,
    timeline,
    attachments: [],
    duplicateOf: row.duplicate_of_project_id
      ? {
          id: Number(row.duplicate_of_project_id),
          ref: row.duplicate_of_ref || "",
          title: row.duplicate_of_title || "",
          status: row.duplicate_of_status || "",
        }
      : null,
    questions: questionRows.map((question) => ({
      id: Number(question.id),
      question: question.question,
      status: question.status === "answered" ? "answered" : "pending",
      answer: question.answer || "",
      createdAt: Number(question.created_at ?? 0),
      answeredAt: question.answered_at == null ? null : Number(question.answered_at),
    })),
  };
}

export interface NewDemandFields {
  boardId: string;
  title: string;
  titleEn: string;
  purpose: string;
  internalProjectNo: string;
  objectTypes: string[];
  method: string;
  usageEnv: string;
  supplierQuals: string;
  items: { nameZh: string; spec?: string; quantity: number; qtyUnit: string }[];
  category: string;
  /** 品目骨架节点码（UGT-…）；与主站 RFQ 的 primary_ugt_code 同口径 */
  commodityCode: string;
  description: string;
  buyerName: string;
  buyerType: string;
  valueAmount: number | null;
  currency: string;
  hideBudget: boolean;
  deadline: string;
  delivery: string;
  sourceUrl: string;
  contactEmail: string;
  paymentTerms: string;
  incoterm: string;
  incotermPlace: string;
  incotermVersion: string;
  fundingSource: string;
  deliveryCity: string;
  installNeeds: string[];
  batchDelivery: boolean;
  batchNote: string;
  logisticsNote: string;
  supplierType: string;
  contactDisclosure: string;
  allowPartialBid: boolean;
  maxAwardLots: string;
  qtyTolerance: string;
  supplierConfirmDate: string;
  contractDate: string;
  authorizePublish: boolean;
  notes: string;
  attachments: { name?: string; size?: string }[];
}

/**
 * 国家行业代理发布需求：直接写入主站同一张 procurement_projects。
 * 代理单没有主站采购方账号，buyer_id = NULL；来源 / 代理账号 / 代理板块写入新增的来源字段。
 * 不写 partner_demands。审核由 intelligence-daily 的「需求发布审核」完成。
 */
export async function createDemand(accountId: number, input: NewDemandFields): Promise<{ id: number; ref: string }> {
  const conn = await getPool().getConnection();
  const nowSec = Math.floor(Date.now() / 1000);
  const deadlineSec = Math.floor(new Date(`${input.deadline}T23:59:59+08:00`).getTime() / 1000);
  const year = new Date().getFullYear();
  try {
    await conn.beginTransaction();
    const [boardRows] = await conn.query<(RowDataPacket & { country_name: string; country_code: string })[]>(
      "SELECT country_name, country_code FROM demand_boards WHERE id = ? LIMIT 1",
      [input.boardId]
    );
    const board = boardRows[0];
    const placeholder = "TMP-" + crypto.randomUUID();
    const [res] = await conn.execute<ResultSetHeader>(
      `INSERT INTO procurement_projects
        (reference, buyer_id, source_type, partner_account_id, partner_board_id, buyer_name, buyer_type,
         contact_email, source_url, version_no, status, title_zh, title_en, background, purpose, object_types, method,
         internal_project_no, usage_env, supplier_quals, payment_terms, incoterm, authorize_publish,
         budget_amount, budget_currency, budget_public, delivery_country, delivery_country_code, delivery_address,
         deadline_date, quote_deadline_at, primary_ugt_code, requirement_verify, created_at, submitted_at, updated_at)
       VALUES (?, NULL, 'partner_agent', ?, ?, ?, ?, ?, ?, 1, 'under_review', ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [
        placeholder,
        accountId,
        input.boardId,
        input.buyerName,
        input.buyerType,
        input.contactEmail || null,
        input.sourceUrl || null,
        input.title,
        input.titleEn || null,
        input.description,
        input.purpose || "real",
        input.objectTypes.join(",") || "goods",
        input.method || "rfq",
        input.internalProjectNo || null,
        input.usageEnv || null,
        input.supplierQuals || null,
        input.paymentTerms || null,
        input.incoterm || null,
        input.authorizePublish ? 1 : 0,
        input.valueAmount,
        input.currency,
        input.hideBudget ? 0 : 1,
        board?.country_name || null,
        board?.country_code || null,
        input.delivery,
        input.deadline,
        deadlineSec,
        input.commodityCode,
        nowSec,
        nowSec,
        nowSec,
      ]
    );
    const id = Number(res.insertId);
    const ref = `OSPR-${year}-${String(id).padStart(6, "0")}`;
    await conn.execute("UPDATE procurement_projects SET reference = ? WHERE id = ?", [ref, id]);
    await conn.execute(
      `UPDATE procurement_projects
          SET delivery_city = ?, funding_source = ?, install_needs = ?, batch_delivery = ?, batch_note = ?,
              logistics_note = ?, supplier_type = ?, contact_disclosure = ?, allow_partial_bid = ?,
              max_award_lots = ?, qty_tolerance = ?, incoterm_place = ?, incoterm_version = ?,
              supplier_confirm_date = ?, contract_date = ?
        WHERE id = ?`,
      [
        input.deliveryCity || null,
        input.fundingSource || null,
        input.installNeeds.join(",") || null,
        input.batchDelivery ? 1 : 0,
        input.batchNote || null,
        input.logisticsNote || null,
        input.supplierType || "any",
        input.contactDisclosure || "org_only",
        input.allowPartialBid ? 1 : 0,
        input.maxAwardLots ? Number(input.maxAwardLots) : null,
        input.qtyTolerance || null,
        input.incotermPlace || null,
        input.incotermVersion || null,
        input.supplierConfirmDate || null,
        input.contractDate || null,
        id,
      ]
    );
    for (let i = 0; i < input.items.length; i += 1) {
      const it = input.items[i];
      await conn.execute(
        `INSERT INTO procurement_items
          (project_id, lot_id, line_no, name_zh, spec, quantity, qty_unit, alternatives_allowed, created_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, 1, ?)`,
        [id, i + 1, it.nameZh, it.spec || null, it.quantity, it.qtyUnit, nowSec]
      );
    }
    await conn.execute(
      `INSERT INTO procurement_events (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
       VALUES (?, 1, 'partner', ?, 'partner_submitted', ?, ?)`,
      [id, accountId, JSON.stringify({ label: "提交审核", tone: null, note: null }), nowSec]
    );
    await conn.commit();
    return { id, ref };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export type ReviewAction = "approve" | "return";
export type ReviewResult = { ok: true } | { ok: false; reason: "not_found" | "forbidden" | "conflict" };

/**
 * 平台审核模拟在正式版里应由审核后台完成；此处保留给内部联调，
 * 仍按登录账号的板块授权做校验（非公开接口）。
 */
export async function reviewDemand(accountId: number, id: number, action: ReviewAction): Promise<ReviewResult> {
  const r = await rows<RowDataPacket & { board_id: string; status: string }>(
    "SELECT board_id, status FROM partner_demands WHERE id = ?",
    [id]
  );
  const row = r[0];
  if (!row) return { ok: false, reason: "not_found" };
  if (!(await hasBoardAccess(accountId, row.board_id))) return { ok: false, reason: "forbidden" };
  if (row.status !== "under_review") return { ok: false, reason: "conflict" };

  const conn = await getPool().getConnection();
  const now = todayISO();
  try {
    await conn.beginTransaction();
    if (action === "approve") {
      await conn.execute(
        "UPDATE partner_demands SET status = 'published', published_at = ?, updated_at = ?, review_note = '' WHERE id = ?",
        [now, now, id]
      );
      await conn.execute(
        "INSERT INTO partner_demand_events (demand_id, label, tone, note, at) VALUES (?, '已发布', 'success', '审核团队已通过。', ?)",
        [id, now]
      );
    } else {
      const note = "请说明预计交付时间，并附上最新的官方公告。";
      await conn.execute(
        "UPDATE partner_demands SET status = 'need_info', updated_at = ?, review_note = ? WHERE id = ?",
        [now, note, id]
      );
      await conn.execute(
        "INSERT INTO partner_demand_events (demand_id, label, tone, note, at) VALUES (?, '需修改', 'warning', ?, ?)",
        [id, note, now]
      );
    }
    await conn.commit();
    return { ok: true };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/* ───────────────────────── channel registrations (real users table) ───────────────────────── */

interface UserRegistrationRow extends RowDataPacket {
  id: number;
  name: string;
  phone: string;
  registered_at: string;
  user_type: string;
  account_status: string;
}

/** 手机号脱敏：11 位国内号保留前 3 后 4；带 +86 的先取最后 11 位。 */
export function maskPhone(phone: string): string {
  const digits = String(phone || "").replace(/\D/g, "");
  const local = digits.length > 11 ? digits.slice(-11) : digits;
  if (local.length === 11) return local.slice(0, 3) + "****" + local.slice(-4);
  if (local.length >= 7) return local.slice(0, 3) + "****" + local.slice(-2);
  return "****";
}

function toRegistration(r: UserRegistrationRow): ChannelRegistration {
  return {
    id: Number(r.id),
    name: r.name,
    phone: maskPhone(r.phone),
    registeredAt: r.registered_at,
    accountType: r.user_type || "personal",
    accountStatus: r.account_status || "",
  };
}

/**
 * 真实数据来自既有 users 表：只按 invite_code 查，手机号在返回前脱敏。
 * 注意：既有数据里 users.invite_code 无法区分「手填/扫码/默认码兜底」，
 * 当前统计按数据库的归因字段原样展示（默认码 CH-2B8T6RGB 的 36 条含兜底）。
 */
export async function listRegistrationsForCode(
  inviteCode: string,
  filter: RegistrationFilter = "all",
  q = ""
): Promise<ChannelRegistration[]> {
  const today = todayISO();
  const where: string[] = ["u.invite_code = ?"];
  const params: unknown[] = [inviteCode];

  if (filter === "month") {
    where.push("DATE_FORMAT(u.created_at, '%Y-%m') = ?");
    params.push(today.slice(0, 7));
  } else if (filter === "week") {
    where.push("DATE(u.created_at) BETWEEN ? AND ?");
    params.push(addDaysISO(today, -6), today);
  } else if (filter === "personal") {
    where.push("u.user_type = 'personal'");
  } else if (filter === "enterprise") {
    where.push("u.user_type = 'enterprise'");
  }

  const needle = q.trim();
  if (needle) {
    where.push("(COALESCE(u.display_name, '') LIKE ? OR COALESCE(u.nickname, '') LIKE ? OR COALESCE(u.phone, '') LIKE ?)");
    const like = "%" + needle + "%";
    params.push(like, like, like);
  }

  const r = await rows<UserRegistrationRow>(
    `SELECT u.id,
            COALESCE(NULLIF(u.display_name, ''), NULLIF(u.nickname, ''), '未命名用户') AS name,
            u.phone, u.user_type, u.account_status,
            DATE_FORMAT(u.created_at, '%Y-%m-%d') AS registered_at
       FROM users u
      WHERE ${where.join(" AND ")}
      ORDER BY u.created_at DESC, u.id DESC`,
    params
  );
  return r.map(toRegistration);
}

export async function getChannelSummaryForAccount(accountId: number): Promise<ChannelSummary | null> {
  const grant = await getChannelGrantForAccount(accountId);
  if (!grant) return null;

  const allRegs = await listRegistrationsForCode(grant.code, "all", "");
  const today = todayISO();
  const start7 = addDaysISO(today, -6);
  const ym = today.slice(0, 7);

  const stats: ChannelStats = {
    total: allRegs.length,
    month: allRegs.filter((r) => r.registeredAt.slice(0, 7) === ym).length,
    week: allRegs.filter((r) => r.registeredAt >= start7 && r.registeredAt <= today).length,
    personal: allRegs.filter((r) => r.accountType === "personal").length,
    enterprise: allRegs.filter((r) => r.accountType === "enterprise").length,
  };

  const trend: ChannelTrendBucket[] = [];
  for (let i = 7; i >= 0; i--) {
    const end = addDaysISO(today, -7 * i);
    const start = addDaysISO(end, -6);
    trend.push({
      label: start.slice(5).replace("-", "/"),
      start,
      end,
      count: allRegs.filter((r) => r.registeredAt >= start && r.registeredAt <= end).length,
    });
  }

  return {
    code: grant.code,
    link: `https://osneosmart.com/r/${grant.code}`,
    since: grant.since,
    stats,
    trend,
    recent: allRegs.slice(0, 5),
  };
}

export async function listChannelRegistrations(
  accountId: number,
  filter: RegistrationFilter = "all",
  q = ""
): Promise<ChannelRegistrationsResponse | null> {
  const grant = await getChannelGrantForAccount(accountId);
  if (!grant) return null;
  const items = await listRegistrationsForCode(grant.code, filter, q);
  const all = await listRegistrationsForCode(grant.code, "all", "");
  return { items, total: all.length };
}

/* ───────────────────────── 国家代理申请（直接复用 demand_boards） ───────────────────────── */

interface BoardApplicationRow extends RowDataPacket {
  id: string;
  name: string;
  country_name: string;
  industry_code: string | null;
  status: BoardApplicationStatus;
  review_note: string | null;
  submitted_at: string;
  updated_at: string;
}

function toBoardApplication(r: BoardApplicationRow): BoardApplication {
  return {
    id: r.id,
    name: r.name,
    countryName: r.country_name,
    industryCode: r.industry_code,
    status: r.status,
    reviewNote: r.review_note || "",
    submittedAt: r.submitted_at,
    updatedAt: r.updated_at,
  };
}

const BOARD_APPLICATION_STATUSES: BoardApplicationStatus[] = ["pending_review", "active", "rejected", "paused", "retired"];

/** 我的申请：一国一代理，申请记录就是 demand_boards 里 scope_type='country' 且申请人是当前账号的行。 */
export async function listMyBoardApplications(accountId: number): Promise<BoardApplication[]> {
  const r = await rows<BoardApplicationRow>(
    `SELECT id, name, country_name, industry_code, status, review_note,
            DATE_FORMAT(created_at, '%Y-%m-%d') AS submitted_at,
            DATE_FORMAT(updated_at, '%Y-%m-%d') AS updated_at
       FROM demand_boards
      WHERE created_by_account_id = ?
        AND scope_type = 'industry'
        AND status IN ('pending_review', 'active', 'rejected', 'paused', 'retired')
      ORDER BY updated_at DESC, created_at DESC`,
    [accountId]
  );
  return r
    .filter((x) => BOARD_APPLICATION_STATUSES.includes(x.status))
    .map(toBoardApplication);
}

export interface CreateBoardApplicationInput {
  countryCode: string;
  countryName: string;
  industryCode: string;
  industryName: string;
}

export type CreateBoardApplicationResult =
  | { ok: true; id: string; status: "pending_review" }
  | { ok: false; reason: "duplicate" | "already_active" | "taken"; message: string };

/**
 * 国家 × 行业：同一个 country + industry 只有一个板块/代理。
 * 同一申请人被退回后可以原记录重新提交；同一国家的其他行业可以另建申请。
 */
export async function createBoardApplication(
  accountId: number,
  input: CreateBoardApplicationInput
): Promise<CreateBoardApplicationResult> {
  const existing = await rows<
    RowDataPacket & { id: string; status: string; created_by_account_id: number | null }
  >(
    `SELECT id, status, created_by_account_id
       FROM demand_boards
      WHERE country_code = ? AND scope_type = 'industry' AND industry_code = ?
      LIMIT 1`,
    [input.countryCode, input.industryCode]
  );

  if (existing[0]) {
    const row = existing[0];
    if (Number(row.created_by_account_id) !== accountId) {
      return { ok: false, reason: "taken", message: "该国家的该行业已有代理申请或已入驻，暂不能重复申请。" };
    }
    if (row.status === "pending_review") {
      return { ok: false, reason: "duplicate", message: "您已提交过该国家该行业的代理申请，请等待平台审核。" };
    }
    if (row.status === "active") {
      return { ok: false, reason: "already_active", message: "您已经是该国家该行业的代理。" };
    }
    if (row.status === "rejected") {
      // 被退回的同一申请可修改后重新提交（仍复用同一行，不占新国家名额）
      await getPool().execute(
        "UPDATE demand_boards SET status = 'pending_review', review_note = '', updated_at = NOW() WHERE id = ?",
        [row.id]
      );
      return { ok: true, id: row.id, status: "pending_review" };
    }
    return { ok: false, reason: "taken", message: "该国家该行业当前不可申请。" };
  }

  const id = "board-" + crypto.randomUUID();
  const code = input.countryCode.toUpperCase() + "-" + crypto.randomBytes(3).toString("hex").toUpperCase();
  const name = `${input.countryName} · ${input.industryName}`;
  try {
    await getPool().execute(
      `INSERT INTO demand_boards
        (id, code, country_code, country_name, scope_type, industry_code, name, status, created_by_account_id)
       VALUES (?, ?, ?, ?, 'industry', ?, ?, 'pending_review', ?)`,
      [id, code, input.countryCode, input.countryName, input.industryCode, name, accountId]
    );
    return { ok: true, id, status: "pending_review" };
  } catch (err) {
    // 并发下唯一索引兜底
    const e = err as { code?: string };
    if (e.code === "ER_DUP_ENTRY") {
      return { ok: false, reason: "taken", message: "该国家的该行业已有代理申请或已入驻，暂不能重复申请。" };
    }
    throw err;
  }
}

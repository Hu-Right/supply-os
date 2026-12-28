/**
 * 主站 · 国家行业代理申请（与合作伙伴门户共用同一套账号 / 板块数据）
 *
 * - 主站申请按主站登录账号（Authorization Bearer JWT → users.id）归属，不再沿用浏览器里可能残留的
 *   合作伙伴门户 partner_session（避免把申请挂到别人的渠道商账号上）。
 * - 主站账号首次申请时自动绑定 / 创建 partner_accounts（main_user_id）。
 * - 申请仍写入 demand_boards（scope_type='industry'，industry_code = ISIC Rev.5 行业大类，2 位）。
 * - 一个「国家 + 行业大类」只有一个代理；本人被退回后可复用原记录重新提交。
 */
import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db/pool";
import { verifyAccessToken } from "@/lib/services/jwt";

export const PARTNER_SESSION_COOKIE = "partner_session";

export interface PartnerApplicant {
  id: number;
  name: string;
  org: string;
  email: string;
}

interface PartnerAccountRow extends RowDataPacket {
  id: number;
  name: string;
  org: string;
  email: string | null;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** 读取主站与门户同域的 partner_session Cookie，返回当前有效的合作伙伴账号。 */
export async function getCurrentPartnerAccount(): Promise<PartnerApplicant | null> {
  const store = await cookies();
  const token = store.get(PARTNER_SESSION_COOKIE)?.value;
  if (!token) return null;
  const [rows] = await getPool().query<PartnerAccountRow[]>(
    `SELECT a.id, a.name, a.org, a.email
       FROM partner_sessions s
       JOIN partner_accounts a ON a.id = s.account_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND a.status = 'active'
      LIMIT 1`,
    [hashToken(token), Date.now()]
  );
  const row = rows[0];
  return row ? { id: Number(row.id), name: row.name, org: row.org || "", email: row.email || "" } : null;
}

/** 与合作门户登录同一口径：只接受中国大陆 11 位手机号，允许带 +86 / 0086。 */
export function normalizePartnerPhone(input: unknown): string | null {
  let digits = typeof input === "string" ? input.replace(/\D/g, "") : "";
  if (digits.length === 15 && digits.startsWith("0086")) digits = digits.slice(4);
  else if (digits.length === 13 && digits.startsWith("86")) digits = digits.slice(2);
  return /^1[3-9]\d{9}$/.test(digits) ? digits : null;
}

export async function findPartnerAccountByPhone(phone: string): Promise<number | null> {
  const [rows] = await getPool().query<(RowDataPacket & { id: number })[]>(
    "SELECT id FROM partner_accounts WHERE phone = ? LIMIT 1",
    [phone]
  );
  return rows[0] ? Number(rows[0].id) : null;
}

/** 主站公开申请时为新手机号建立合作伙伴账号；后续仍从门户用手机验证码登录。 */
export async function createPartnerAccountForApplication(input: {
  name: string;
  phone: string;
  org: string;
  email: string | null;
}): Promise<PartnerApplicant> {
  const [result] = await getPool().execute<ResultSetHeader>(
    "INSERT INTO partner_accounts (name, phone, email, initials, org, status) VALUES (?, ?, ?, ?, ?, 'active')",
    [input.name, input.phone, input.email, input.name.trim().slice(0, 1).toUpperCase(), input.org]
  );
  return { id: Number(result.insertId), name: input.name, org: input.org, email: input.email || "" };
}

/** 申请没有创建成功时，删掉刚刚随申请创建的账号（不留下空账号）。 */
export async function deleteUnusedPartnerAccount(accountId: number): Promise<void> {
  await getPool().execute(
    "DELETE FROM partner_accounts WHERE id = ? AND NOT EXISTS (SELECT 1 FROM demand_boards WHERE created_by_account_id = ?)",
    [accountId, accountId]
  );
}

export interface MainSiteUser {
  id: number;
  email: string;
  phone: string | null;
  name: string;
}

/** 从主站登录态（Authorization: Bearer <access token>）取当前主站用户。 */
export async function getMainSiteUserFromRequest(req: Request): Promise<MainSiteUser | null> {
  const auth = req.headers.get("authorization") || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  let uid = 0;
  try {
    uid = Number(verifyAccessToken(match[1]).uid || 0);
  } catch {
    return null;
  }
  if (!uid) return null;
  const [rows] = await getPool().query<
    (RowDataPacket & { id: number; email: string | null; phone: string | null; display_name: string | null; nickname: string | null })[]
  >(
    "SELECT id, email, phone, display_name, nickname FROM users WHERE id = ? AND account_status = 'active' LIMIT 1",
    [uid]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    email: row.email || "",
    phone: row.phone || null,
    name: row.nickname || row.display_name || "合作伙伴",
  };
}

/** 主站账号 → 合作伙伴账号：已有绑定直接返回；同手机号已有合作伙伴账号则绑定；否则创建。 */
export async function getOrCreatePartnerAccountForMainUser(
  user: MainSiteUser,
  input: { org: string }
): Promise<PartnerApplicant> {
  const pool = getPool();
  const [linked] = await pool.query<PartnerAccountRow[]>(
    "SELECT id, name, org, email FROM partner_accounts WHERE main_user_id = ? LIMIT 1",
    [user.id]
  );
  if (linked[0]) {
    return {
      id: Number(linked[0].id),
      name: linked[0].name,
      org: linked[0].org || "",
      email: linked[0].email || "",
    };
  }

  const phone = normalizePartnerPhone(user.phone);
  if (!phone) throw new Error("MAIN_USER_PHONE_MISSING");
  const [byPhone] = await pool.query<(RowDataPacket & { id: number; name: string; org: string; email: string | null; main_user_id: number | null })[]>(
    "SELECT id, name, org, email, main_user_id FROM partner_accounts WHERE phone = ? LIMIT 1",
    [phone]
  );
  if (byPhone[0]) {
    if (byPhone[0].main_user_id != null && Number(byPhone[0].main_user_id) !== user.id) {
      throw new Error("MAIN_USER_PHONE_CONFLICT");
    }
    await pool.execute("UPDATE partner_accounts SET main_user_id = ?, status = 'active' WHERE id = ?", [
      user.id,
      byPhone[0].id,
    ]);
    return {
      id: Number(byPhone[0].id),
      name: byPhone[0].name,
      org: byPhone[0].org || "",
      email: byPhone[0].email || "",
    };
  }

  const name = user.name.trim().slice(0, 50) || "合作伙伴";
  const org = input.org.trim().slice(0, 80) || "未填写";
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO partner_accounts (main_user_id, name, phone, email, initials, org, status)
     VALUES (?, ?, ?, ?, ?, ?, 'active')`,
    [user.id, name, phone, user.email || null, name.slice(0, 1).toUpperCase(), org]
  );
  return { id: Number(result.insertId), name, org, email: user.email || "" };
}

export interface MainSiteBoardApplicationInput {
  countryCode: string;
  countryName: string;
  industryCode: string;
  industryName: string;
}

export type MainSiteBoardApplicationResult =
  | { ok: true; id: string; status: "pending_review" }
  | { ok: false; reason: "duplicate" | "already_active" | "taken"; message: string };

export async function createBoardApplication(
  accountId: number,
  input: MainSiteBoardApplicationInput
): Promise<MainSiteBoardApplicationResult> {
  const existing = await getPool().query<
    (RowDataPacket & { id: string; status: string; created_by_account_id: number | null })[]
  >(
    `SELECT id, status, created_by_account_id
       FROM demand_boards
      WHERE country_code = ? AND scope_type = 'industry' AND industry_code = ?
      LIMIT 1`,
    [input.countryCode, input.industryCode]
  );
  const row = existing[0][0];
  if (row) {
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
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
      return { ok: false, reason: "taken", message: "该国家的该行业已有代理申请或已入驻，暂不能重复申请。" };
    }
    throw err;
  }
}

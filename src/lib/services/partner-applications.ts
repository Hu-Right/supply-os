/**
 * 主站 · 国家行业代理申请（与合作伙伴门户共用同一套账号 / 板块数据）
 *
 * - 登录身份仍由合作伙伴门户的手机验证码登录创建，主站只读取同一个 `partner_session` Cookie。
 * - 申请仍写入 demand_boards（scope_type='industry'，industry_code = ISIC Rev.5 行业大类，2 位）。
 * - 一个「国家 + 行业大类」只有一个代理；本人被退回后可复用原记录重新提交。
 */
import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db/pool";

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

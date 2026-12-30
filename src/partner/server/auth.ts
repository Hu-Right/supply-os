import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { RowDataPacket } from "mysql2";
import type { AccountSummary } from "@/partner/lib/types";
import { getPool } from "./db";

export const SESSION_COOKIE = "partner_session";

function sessionTtlMs(): number {
  const hours = Number(process.env.SESSION_TTL_HOURS || 168);
  return Math.max(1, Number.isFinite(hours) ? hours : 168) * 60 * 60 * 1000;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export interface CreatedSession {
  token: string;
  maxAge: number;
}

export async function createSession(accountId: number): Promise<CreatedSession> {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const now = Date.now();
  const expiresAt = now + sessionTtlMs();
  const pool = getPool();
  await pool.execute("DELETE FROM partner_sessions WHERE expires_at < ?", [now]);
  await pool.execute(
    "INSERT INTO partner_sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [tokenHash, accountId, expiresAt, now]
  );
  return { token, maxAge: Math.floor(sessionTtlMs() / 1000) };
}

export async function revokeSession(token: string): Promise<void> {
  await getPool().execute("DELETE FROM partner_sessions WHERE token_hash = ?", [hashToken(token)]);
}

export function cookieOptions(maxAge: number): {
  httpOnly: boolean;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "1" || process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

interface AccountRow extends RowDataPacket {
  id: number;
  name: string;
  email: string | null;
  phone: string;
  initials: string;
  org: string;
}

function maskAccountPhone(phone: string): string {
  const digits = String(phone || "").replace(/\D/g, "");
  const local = digits.length > 11 ? digits.slice(-11) : digits;
  if (local.length === 11) return local.slice(0, 3) + "****" + local.slice(-4);
  return "****";
}

export function mapAccountRow(row: AccountRow): AccountSummary {
  return {
    id: Number(row.id),
    name: row.name,
    email: row.email || "",
    phone: maskAccountPhone(row.phone || ""),
    initials: row.initials || "",
    org: row.org || "",
  };
}

/** Look up the account for a raw cookie token. Returns null for missing / expired / disabled. */
export async function accountFromToken(token: string): Promise<AccountSummary | null> {
  if (!token) return null;
  const [rows] = await getPool().query<AccountRow[]>(
    `SELECT a.id, a.name, a.email, a.phone, a.initials, a.org
       FROM partner_sessions s
       JOIN partner_accounts a ON a.id = s.account_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND a.status = 'active'
      LIMIT 1`,
    [hashToken(token), Date.now()]
  );
  const row = rows[0];
  return row ? mapAccountRow(row) : null;
}

export async function getSessionAccount(): Promise<AccountSummary | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return accountFromToken(token);
}

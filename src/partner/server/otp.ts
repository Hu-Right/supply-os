import "server-only";
import crypto from "node:crypto";
import type { RowDataPacket } from "mysql2";
import { getPool } from "./db";

const OTP_TTL_MS = Math.max(1, Number(process.env.OTP_TTL_MINUTES || 10)) * 60 * 1000;
const RESEND_COOLDOWN_MS = Math.max(10, Number(process.env.OTP_RESEND_SECONDS || 60)) * 1000;

/** 把用户输入的手机号规范成 11 位大陆手机号（去掉 +86 / 空格 / 短横线）。 */
export function normalizePhone(input: string): string | null {
  let digits = String(input || "").replace(/\D/g, "");
  if (digits.length === 15 && digits.startsWith("0086")) digits = digits.slice(4);
  else if (digits.length === 13 && digits.startsWith("86")) digits = digits.slice(2);
  if (!/^1[3-9]\d{9}$/.test(digits)) return null;
  return digits;
}

export function maskPhoneDigits(digits: string): string {
  if (digits.length !== 11) return "****";
  return digits.slice(0, 3) + "****" + digits.slice(-4);
}

function hashCode(phone: string, code: string): string {
  const secret = process.env.OTP_HASH_SECRET || "dev-only-otp-secret-change-me";
  return crypto.createHmac("sha256", secret).update(phone + ":" + code).digest("hex");
}

interface AliyunSmsClient {
  sendSms(request: unknown): Promise<{ body?: { code?: string; message?: string } }>;
}

async function sendVerificationSms(phone: string, code: string): Promise<void> {
  const provider = process.env.SMS_PROVIDER || "aliyun";
  if (provider === "mock") {
    // 仅本地联调；不要在生产环境使用。
    console.log(`[SMS-MOCK] ${maskPhoneDigits(phone)} -> ${code}`);
    return;
  }
  if (provider !== "aliyun") throw new Error("SMS_PROVIDER 不支持: " + provider);

  const id = process.env.SMS_ACCESS_KEY_ID;
  const secret = process.env.SMS_ACCESS_KEY_SECRET;
  const signName = process.env.SMS_SIGN_NAME;
  const templateCode = process.env.SMS_TEMPLATE_CODE;
  if (!id || !secret || !signName || !templateCode) throw new Error("SMS_NOT_CONFIGURED");

  const Dysmsapi = await import("@alicloud/dysmsapi20170525");
  const OpenApi = await import("@alicloud/openapi-client");
  const config = new OpenApi.Config({
    accessKeyId: id,
    accessKeySecret: secret,
    endpoint: "dysmsapi.aliyuncs.com",
  });
  const Client = (Dysmsapi as unknown as { default: new (c: unknown) => AliyunSmsClient }).default;
  const Request = (Dysmsapi as unknown as { SendSmsRequest: new (r: unknown) => unknown }).SendSmsRequest;
  const client = new Client(config);
  const request = new Request({
    phoneNumbers: phone,
    signName,
    templateCode,
    templateParam: JSON.stringify({ code }),
  });
  const response = await client.sendSms(request);
  const body = response.body;
  if (body?.code !== "OK") {
    throw new Error("SMS_SEND_FAILED: " + (body?.message || body?.code || "unknown"));
  }
}

export type IssueCodeResult =
  | { ok: true; expiresInSeconds: number; devCode?: string }
  | { ok: false; reason: "too_frequent"; retryAfterSeconds: number }
  | { ok: false; reason: "sms_failed" };

export async function issueLoginCode(phone: string): Promise<IssueCodeResult> {
  const pool = getPool();
  const now = Date.now();

  const [lastRows] = await pool.query<RowDataPacket[]>(
    "SELECT created_at FROM partner_login_codes WHERE phone = ? ORDER BY id DESC LIMIT 1",
    [phone]
  );
  const last = lastRows[0];
  if (last) {
    const elapsed = now - Number(last.created_at);
    if (elapsed < RESEND_COOLDOWN_MS) {
      return { ok: false, reason: "too_frequent", retryAfterSeconds: Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000) };
    }
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const codeHash = hashCode(phone, code);
  await pool.execute(
    "INSERT INTO partner_login_codes (phone, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)",
    [phone, codeHash, now + OTP_TTL_MS, now]
  );

  try {
    await sendVerificationSms(phone, code);
  } catch (err) {
    console.error("[OTP] 短信发送失败", maskPhoneDigits(phone), err instanceof Error ? err.message : err);
    await pool.execute("DELETE FROM partner_login_codes WHERE phone = ? AND code_hash = ? AND created_at = ?", [
      phone,
      codeHash,
      now,
    ]);
    return { ok: false, reason: "sms_failed" };
  }

  return {
    ok: true,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    // 只有 SMS_PROVIDER=mock 的本地联调才把验证码返回给前端（此时并没有发短信）
    ...(providerIsMock() ? { devCode: code } : {}),
  };
}

function providerIsMock(): boolean {
  return (process.env.SMS_PROVIDER || "aliyun") === "mock";
}

export type VerifyCodeResult =
  | { ok: true }
  | { ok: false; reason: "invalid" | "expired" | "too_many" };

export async function verifyLoginCode(phone: string, code: string): Promise<VerifyCodeResult> {
  const pool = getPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT id, code_hash, expires_at, attempts, consumed_at FROM partner_login_codes WHERE phone = ? ORDER BY id DESC LIMIT 1",
    [phone]
  );
  const row = rows[0];
  if (!row || row.consumed_at !== null) return { ok: false, reason: "invalid" };
  if (Number(row.attempts) >= 5) return { ok: false, reason: "too_many" };
  if (Number(row.expires_at) < Date.now()) return { ok: false, reason: "expired" };

  const expected = String(row.code_hash);
  const actual = hashCode(phone, code);
  const a = Buffer.from(actual, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    await pool.execute("UPDATE partner_login_codes SET attempts = attempts + 1 WHERE id = ?", [row.id]);
    return { ok: false, reason: "invalid" };
  }

  await pool.execute("UPDATE partner_login_codes SET consumed_at = ?, attempts = attempts + 1 WHERE id = ?", [
    Date.now(),
    row.id,
  ]);
  return { ok: true };
}

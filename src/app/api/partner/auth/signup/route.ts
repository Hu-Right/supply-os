import { NextResponse } from "next/server";
import { apiError, readJson } from "@/partner/server/api";
import { cookieOptions, createSession, SESSION_COOKIE } from "@/partner/server/auth";
import { normalizePhone, verifyLoginCode } from "@/partner/server/otp";
import { createPartnerAccount, getAccountByPhone } from "@/partner/server/queries";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/partner/auth/signup { phone, code, name, org, email? }
 * 校验注册验证码 → 建 partner_accounts（无任何权限）→ 自动登录 → 去 /apply 申请板块。
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_JSON", "请求体不是合法 JSON");

  const phone = normalizePhone(typeof body.phone === "string" ? body.phone : "");
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim() : "";
  const org = typeof body.org === "string" ? body.org.replace(/\s+/g, " ").trim() : "";
  const emailRaw = typeof body.email === "string" ? body.email.trim() : "";
  const email = emailRaw || null;

  if (!phone) return apiError(400, "INVALID_PHONE", "请输入正确的 11 位手机号");
  if (!/^\d{6}$/.test(code)) return apiError(400, "INVALID_CODE", "请输入 6 位验证码");
  if (name.length < 2 || name.length > 50) return apiError(400, "INVALID_NAME", "请填写真实姓名（2-50 个字）");
  if (org.length < 2 || org.length > 80) return apiError(400, "INVALID_ORG", "请填写所在机构或单位名称（2-80 个字）");
  if (email && (email.length > 190 || !EMAIL_RE.test(email))) {
    return apiError(400, "INVALID_EMAIL", "请输入正确的邮箱");
  }

  if (await getAccountByPhone(phone)) {
    return apiError(409, "ACCOUNT_EXISTS", "该手机号已开通账号，请直接登录。");
  }

  const verified = await verifyLoginCode(phone, code);
  if (!verified.ok) {
    if (verified.reason === "expired") return apiError(401, "CODE_EXPIRED", "验证码已过期，请重新获取");
    if (verified.reason === "too_many") return apiError(429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请重新获取验证码");
    return apiError(401, "INVALID_CODE", "验证码不正确");
  }

  let account;
  try {
    account = await createPartnerAccount({ name, phone, org, email });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === "ER_DUP_ENTRY") return apiError(409, "ACCOUNT_EXISTS", "该手机号已开通账号，请直接登录。");
    throw err;
  }

  const session = await createSession(account.id);
  const res = NextResponse.json({ ok: true, redirect: "/partner/apply" });
  res.cookies.set(SESSION_COOKIE, session.token, cookieOptions(session.maxAge));
  return res;
}

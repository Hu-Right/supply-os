import { NextResponse } from "next/server";
import { landingPath } from "@/partner/lib/format";
import { apiError, readJson } from "@/partner/server/api";
import { cookieOptions, createSession, SESSION_COOKIE } from "@/partner/server/auth";
import { normalizePhone, verifyLoginCode } from "@/partner/server/otp";
import { getAccountByPhone, getCapabilitiesForAccount } from "@/partner/server/queries";

/**
 * POST /api/partner/auth/verify-code  { phone, code }
 * 验证通过 → 新建会话（HttpOnly Cookie）→ 按数据库里的授权返回落地页。
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_JSON", "请求体不是合法 JSON");

  const phone = normalizePhone(typeof body.phone === "string" ? body.phone : "");
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!phone) return apiError(400, "INVALID_PHONE", "请输入正确的 11 位手机号");
  if (!/^\d{6}$/.test(code)) return apiError(400, "INVALID_CODE", "请输入 6 位验证码");

  const result = await verifyLoginCode(phone, code);
  if (!result.ok) {
    if (result.reason === "expired") return apiError(401, "CODE_EXPIRED", "验证码已过期，请重新获取");
    if (result.reason === "too_many") return apiError(429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请重新获取验证码");
    return apiError(401, "INVALID_CODE", "验证码不正确");
  }

  const account = await getAccountByPhone(phone);
  if (!account) return apiError(403, "ACCOUNT_UNAVAILABLE", "该账号已停用或不存在");

  const session = await createSession(account.id);
  const caps = await getCapabilitiesForAccount(account.id);
  const res = NextResponse.json({ ok: true, redirect: landingPath(caps) });
  res.cookies.set(SESSION_COOKIE, session.token, cookieOptions(session.maxAge));
  return res;
}

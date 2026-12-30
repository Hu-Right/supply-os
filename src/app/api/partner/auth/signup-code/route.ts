import { NextResponse } from "next/server";
import { apiError, readJson } from "@/partner/server/api";
import { issueLoginCode, normalizePhone } from "@/partner/server/otp";
import { getAccountByPhone } from "@/partner/server/queries";

/**
 * POST /api/partner/auth/signup-code { phone }
 * 入驻方自助注册用验证码：只给还没开通的手机号发；已开通的手机号提示直接登录。
 * 与登录验证码共用同一张验证码表（手机号 + 哈希 + 过期时间），不增加字段。
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_JSON", "请求体不是合法 JSON");

  const phone = normalizePhone(typeof body.phone === "string" ? body.phone : "");
  if (!phone) return apiError(400, "INVALID_PHONE", "请输入正确的 11 位手机号");

  if (await getAccountByPhone(phone)) {
    return apiError(409, "ACCOUNT_EXISTS", "该手机号已开通账号，请直接登录。");
  }

  const result = await issueLoginCode(phone);
  if (!result.ok) {
    if (result.reason === "too_frequent") {
      return apiError(429, "SEND_TOO_FREQUENT", `发送太频繁，请 ${result.retryAfterSeconds} 秒后再试。`);
    }
    return apiError(502, "SMS_SEND_FAILED", "验证码发送失败，请稍后重试。");
  }

  return NextResponse.json({
    ok: true,
    expiresInSeconds: result.expiresInSeconds,
    ...(result.devCode ? { devCode: result.devCode } : {}),
  });
}

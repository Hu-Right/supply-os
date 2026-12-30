import { NextResponse } from "next/server";
import { apiError, readJson } from "@/partner/server/api";
import { issueLoginCode, normalizePhone } from "@/partner/server/otp";
import { getAccountByPhone } from "@/partner/server/queries";

/**
 * POST /api/partner/auth/send-code  { phone }
 * 只给「已开通的合作伙伴账号」绑定的手机号发短信（channel_partners 同步进来的账号等）。
 * 同一手机号 60 秒内只能发一次；验证码 10 分钟有效。
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_JSON", "请求体不是合法 JSON");

  const phone = normalizePhone(typeof body.phone === "string" ? body.phone : "");
  if (!phone) return apiError(400, "INVALID_PHONE", "请输入正确的 11 位手机号");

  const account = await getAccountByPhone(phone);
  if (!account) {
    return apiError(404, "ACCOUNT_NOT_FOUND", "该手机号未开通合作伙伴账号，请联系云境合作伙伴经理。");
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
    // 仅当本地 SMS_PROVIDER=mock 时存在；真实的 aliyun 模式不会返回
    ...(result.devCode ? { devCode: result.devCode } : {}),
  });
}

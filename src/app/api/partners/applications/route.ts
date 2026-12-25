/**
 * 主站 · 提交国家行业代理申请
 * 需要合作伙伴门户的手机验证码登录态（partner_session Cookie）。
 * 入参：{ countryCode, industryCode }，industryCode 必须是 ISIC Rev.5 小类（4 位）。
 */
import { NextResponse } from "next/server";
import { COUNTRY_CODES } from "@/shared/constants/countries";
import { findIsicNode } from "@/shared/data/isicRev5";
import { createBoardApplication, getCurrentPartnerAccount } from "@/lib/services/partner-applications";

function countryNameOf(code: string): string | null {
  if (!(COUNTRY_CODES as readonly string[]).includes(code)) return null;
  try {
    return new Intl.DisplayNames(["zh-CN"], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
}

export async function POST(req: Request) {
  const account = await getCurrentPartnerAccount();
  if (!account) {
    return NextResponse.json(
      { ok: false, error: { code: "UNAUTHENTICATED", message: "登录已失效，请重新登录合作伙伴账号。" } },
      { status: 401 }
    );
  }

  const body = (await req.json().catch(() => null)) as { countryCode?: unknown; industryCode?: unknown } | null;
  if (!body) return NextResponse.json({ ok: false, error: { message: "请求格式不正确" } }, { status: 400 });

  const countryCode = typeof body.countryCode === "string" ? body.countryCode.trim().toUpperCase() : "";
  const countryName = countryNameOf(countryCode);
  if (!countryName) return NextResponse.json({ ok: false, error: { message: "请选择国家或地区" } }, { status: 400 });

  const industryCode = typeof body.industryCode === "string" ? body.industryCode.trim() : "";
  const industry = findIsicNode(industryCode);
  if (!industry || industry.level !== 4) {
    return NextResponse.json({ ok: false, error: { message: "请选择有效的 ISIC 行业小类" } }, { status: 400 });
  }

  const result = await createBoardApplication(account.id, {
    countryCode,
    countryName,
    industryCode: industry.code,
    industryName: industry.nameZh,
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: { message: result.message, code: result.reason } }, { status: 409 });
  }
  return NextResponse.json({ ok: true, id: result.id, status: result.status }, { status: 201 });
}

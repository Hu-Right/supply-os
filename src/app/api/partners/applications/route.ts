/**
 * 主站 · 提交国家行业代理申请
 *
 * 主站申请页不要求先有合作伙伴账号：
 *  - 已登录（partner_session Cookie）：直接把申请挂到当前账号；
 *  - 未登录：随申请填写姓名 / 机构 / 手机号 / 邮箱，为这个手机号创建合作伙伴账号并提交申请；
 *    手机验证码登录仍在合作伙伴门户（这里不发送验证码、不创建登录态）。
 * 入参：{ countryCode, industryCode, name?, org?, phone?, email? }
 * industryCode 必须是 ISIC Rev.5 行业大类（Division，2 位，87 个）。
 */
import { NextResponse } from "next/server";
import { COUNTRY_CODES } from "@/shared/constants/countries";
import { findIsicNode } from "@/shared/data/isicRev5";
import {
  createBoardApplication,
  createPartnerAccountForApplication,
  deleteUnusedPartnerAccount,
  findPartnerAccountByPhone,
  getCurrentPartnerAccount,
  normalizePartnerPhone,
} from "@/lib/services/partner-applications";

function countryNameOf(code: string): string | null {
  if (!(COUNTRY_CODES as readonly string[]).includes(code)) return null;
  try {
    return new Intl.DisplayNames(["zh-CN"], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as
    | {
        countryCode?: unknown;
        industryCode?: unknown;
        name?: unknown;
        org?: unknown;
        phone?: unknown;
        email?: unknown;
      }
    | null;
  if (!body) return NextResponse.json({ ok: false, error: { message: "请求格式不正确" } }, { status: 400 });

  const countryCode = typeof body.countryCode === "string" ? body.countryCode.trim().toUpperCase() : "";
  const countryName = countryNameOf(countryCode);
  if (!countryName) return NextResponse.json({ ok: false, error: { message: "请选择国家或地区" } }, { status: 400 });

  const industryCode = typeof body.industryCode === "string" ? body.industryCode.trim() : "";
  const industry = findIsicNode(industryCode);
  if (!industry || industry.level !== 2) {
    return NextResponse.json({ ok: false, error: { message: "请选择有效的 ISIC 行业大类" } }, { status: 400 });
  }

  let account = await getCurrentPartnerAccount();
  let createdAccountId: number | null = null;
  let accountCreated = false;

  if (!account) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const org = typeof body.org === "string" ? body.org.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const phone = normalizePartnerPhone(body.phone);

    if (name.length < 2 || name.length > 50) {
      return NextResponse.json({ ok: false, error: { message: "请填写 2-50 个字符的姓名" } }, { status: 400 });
    }
    if (org.length < 2 || org.length > 80) {
      return NextResponse.json({ ok: false, error: { message: "请填写 2-80 个字符的机构或单位名称" } }, { status: 400 });
    }
    if (!phone) {
      return NextResponse.json({ ok: false, error: { message: "请输入正确的 11 位手机号" } }, { status: 400 });
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ ok: false, error: { message: "邮箱格式不正确" } }, { status: 400 });
    }

    if (await findPartnerAccountByPhone(phone)) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "ACCOUNT_EXISTS",
            message: "该手机号已有合作伙伴账号，请先到合作伙伴门户用验证码登录，再回到主站提交申请。",
          },
        },
        { status: 409 }
      );
    }

    account = await createPartnerAccountForApplication({ name, phone, org, email: email || null });
    createdAccountId = account.id;
    accountCreated = true;
  }

  try {
    const result = await createBoardApplication(account.id, {
      countryCode,
      countryName,
      industryCode: industry.code,
      industryName: industry.nameZh,
    });
    if (!result.ok) {
      if (createdAccountId) await deleteUnusedPartnerAccount(createdAccountId).catch(() => {});
      return NextResponse.json({ ok: false, error: { message: result.message, code: result.reason } }, { status: 409 });
    }
    return NextResponse.json({ ok: true, id: result.id, status: result.status, accountCreated }, { status: 201 });
  } catch (err) {
    if (createdAccountId) await deleteUnusedPartnerAccount(createdAccountId).catch(() => {});
    throw err;
  }
}

/**
 * 主站 · 提交国家行业代理申请
 *
 * 归属以主站登录账号为准（Authorization Bearer JWT → users.id），不再读取合作伙伴工作区的
 * partner_session Cookie，避免浏览器里残留的渠道商登录态把申请挂到别人账号。
 *  - 主站已登录：主站账号绑定 / 自动创建 partner_accounts（main_user_id），申请挂到该账号；
 *  - 主站未登录：按填写的手机号创建新合作伙伴账号（已有手机号则让用户先登录门户）。
 * 入参：{ countryCode, industryCode, name?, org?, phone?, email? }
 * industryCode 必须是 ISIC Rev.5 行业大类（Division，2 位，87 个）。
 */
import { NextResponse } from "next/server";
import { COUNTRY_CODES } from "@/shared/constants/countries";
import { findIsicNode } from "@/shared/data/isicRev5";
import {
  PARTNER_SESSION_COOKIE,
  createBoardApplication,
  createPartnerAccountForApplication,
  deleteUnusedPartnerAccount,
  findPartnerAccountByPhone,
  getMainSiteUserFromRequest,
  getOrCreatePartnerAccountForMainUser,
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

  const mainUser = await getMainSiteUserFromRequest(req);
  let account: Awaited<ReturnType<typeof getOrCreatePartnerAccountForMainUser>> | null = null;
  let createdAccountId: number | null = null;
  let accountCreated = false;

  if (mainUser) {
    const org = typeof body.org === "string" ? body.org.trim() : "";
    try {
      account = await getOrCreatePartnerAccountForMainUser(mainUser, { org });
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "MAIN_USER_PHONE_MISSING") {
        return NextResponse.json(
          { ok: false, error: { message: "请先在主站账号绑定手机号，再申请国家行业代理。" } },
          { status: 400 }
        );
      }
      if (code === "MAIN_USER_PHONE_CONFLICT") {
        return NextResponse.json(
          { ok: false, error: { code: "ACCOUNT_EXISTS", message: "该手机号已绑定其他主站账号，无法重复申请。" } },
          { status: 409 }
        );
      }
      throw err;
    }
  } else {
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
            message: "该手机号已有合作伙伴账号，请先到合作伙伴工作区用验证码登录，再回到主站提交申请。",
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
    const response = NextResponse.json({ ok: true, id: result.id, status: result.status, accountCreated }, { status: 201 });
    // 清掉可能残留的其他合作伙伴工作区登录态，避免用户再看到错误账号的申请列表。
    response.cookies.set(PARTNER_SESSION_COOKIE, "", { path: "/", maxAge: 0 });
    return response;
  } catch (err) {
    if (createdAccountId) await deleteUnusedPartnerAccount(createdAccountId).catch(() => {});
    throw err;
  }
}

import { NextResponse } from "next/server";
import { countryNameOf } from "@/partner/lib/countries";
import { findIsicNode } from "@/partner/lib/isic";
import { apiError, readJson } from "@/partner/server/api";
import { getSessionAccount } from "@/partner/server/auth";
import { createBoardApplication, listMyBoardApplications } from "@/partner/server/queries";

/** 我的国家代理申请列表。 */
export async function GET() {
  const account = await getSessionAccount();
  if (!account) return apiError(401, "UNAUTHENTICATED", "请先登录");
  return NextResponse.json({ items: await listMyBoardApplications(account.id) });
}

/**
 * 申请成为国家行业代理（一个国家 × 一个行业一个代理）。
 * 入参收 countryCode + industryCode（ISIC Rev.5 Division 行业大类，2 位）；国家名、行业名、展示名全部由服务端查出来。
 */
export async function POST(req: Request) {
  const account = await getSessionAccount();
  if (!account) return apiError(401, "UNAUTHENTICATED", "请先登录");

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_JSON", "请求体不是合法 JSON");

  const rawCountry = typeof body.countryCode === "string" ? body.countryCode.trim().toUpperCase() : "";
  const countryName = countryNameOf(rawCountry);
  if (!countryName) return apiError(400, "INVALID_COUNTRY", "请选择国家或地区");

  const rawIndustry = typeof body.industryCode === "string" ? body.industryCode.trim() : "";
  const industry = findIsicNode(rawIndustry);
  if (!industry || industry.level !== 2) return apiError(400, "INVALID_INDUSTRY", "请选择有效的 ISIC 行业大类");

  const result = await createBoardApplication(account.id, {
    countryCode: rawCountry,
    countryName,
    industryCode: industry.code,
    industryName: industry.nameZh,
  });
  if (!result.ok) return apiError(409, result.reason.toUpperCase(), result.message);
  return NextResponse.json({ ok: true, id: result.id, status: result.status }, { status: 201 });
}

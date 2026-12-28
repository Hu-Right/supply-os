/**
 * GET /api/procurement/agent-context?boardId=...
 *
 * 国家行业代理复用主站 RFQ 向导时读取板块上下文：只返回国家/地区与板块名称，
 * 用于预填并锁定交付国家。真正的发布权限在创建/保存/提交时逐次校验，
 * 这里不返回账号信息，也不作为授权依据。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";

export async function GET(req: NextRequest) {
  const boardId = (req.nextUrl.searchParams.get("boardId") || "").trim();
  if (!boardId) return NextResponse.json({ error: "缺少板块" }, { status: 400 });

  const [rows] = await getPool().query(
    `SELECT id, name, country_code, country_name, industry_code
       FROM demand_boards
      WHERE id = ? AND status = 'active'
      LIMIT 1`,
    [boardId],
  );
  const row = (rows as Array<{
    id: string;
    name: string;
    country_code: string;
    country_name: string;
    industry_code: string | null;
  }>)[0];
  if (!row) return NextResponse.json({ error: "板块不存在或尚未生效" }, { status: 404 });

  return NextResponse.json({
    board: {
      id: row.id,
      name: row.name,
      countryCode: row.country_code,
      countryName: row.country_name,
      industryCode: row.industry_code || "",
    },
  });
}

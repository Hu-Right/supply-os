import { NextRequest, NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { getPool } from "@/partner/server/db";

/**
 * GET /api/partner/commodity/tree?parent=
 * 子站发布需求时选择品目分类：读主站同一张 commodity_backbone。
 * parent 为空返回 32 个品目大类；传节点码返回下一级（大类→中类→小类→子类→品目）。
 */
export async function GET(req: NextRequest) {
  const parent = (req.nextUrl.searchParams.get("parent") || "").trim();
  if (parent && !/^UGT-\d{2}(?:\d{2}){0,4}$/.test(parent)) {
    return NextResponse.json({ error: { message: "品目节点不正确" } }, { status: 400 });
  }
  const [rows] = parent
    ? await getPool().query<(RowDataPacket & { code: string; name_zh: string | null; name_en: string | null })[]>(
        "SELECT code, name_zh, name_en FROM commodity_backbone WHERE parent_code = ? AND status = 1 ORDER BY sort, code",
        [parent]
      )
    : await getPool().query<(RowDataPacket & { code: string; name_zh: string | null; name_en: string | null })[]>(
        "SELECT code, name_zh, name_en FROM commodity_backbone WHERE level = 1 AND status = 1 ORDER BY sort, code"
      );

  return NextResponse.json({
    options: rows.map((r) => ({
      code: String(r.code),
      name: String(r.name_zh || r.name_en || r.code),
      key: String(r.code),
      nameZh: String(r.name_zh || r.name_en || r.code),
      nameEn: String(r.name_en || r.name_zh || r.code),
    })),
  });
}

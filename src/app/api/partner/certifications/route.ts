import { NextResponse } from "next/server";
import { getPool } from "@/partner/server/db";

/** GET /api/partner/certifications — 认证要求字典（与主站 RFQ 同一张 supplier_certifications） */
export async function GET() {
  const [rows] = await getPool().query(
    "SELECT id, code, name, category FROM supplier_certifications WHERE is_active = 1 AND is_certificate = 1 ORDER BY id",
  );
  return NextResponse.json(
    (rows as Array<Record<string, unknown>>).map((row) => ({
      id: Number(row.id),
      code: String(row.code ?? ""),
      name: String(row.name ?? ""),
      category: String(row.category ?? ""),
    })),
  );
}

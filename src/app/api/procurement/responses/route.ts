/**
 * GET /api/procurement/responses — 当前登录供应商的报价列表
 *
 * @module app/api/procurement/responses/route
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute } from "@/lib/middleware/route-handler";
import { listSupplierResponses } from "@/lib/services/procurement/responses-my";

export const GET = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  const items = await listSupplierResponses(getPool(), auth.userId);
  return NextResponse.json({ items });
});

/**
 * DELETE /api/procurement/buyer/partner-authorizations/[id] — 撤销代理授权
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS } from "@/shared/constants/api";
import { revokePartnerAuthorization } from "@/lib/services/procurement/partner-authorizations";

interface Ctx { params: Promise<{ id: string }>; }

export const DELETE = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const authId = Number(id);
  if (!Number.isFinite(authId) || authId <= 0) routeError(400, EC_INVALID_PARAMS, "无效的授权 ID");
  let body: Record<string, unknown> = {};
  try { body = await req.json() as Record<string, unknown>; } catch { /* 空 body 允许，下面校验原因 */ }
  const result = await revokePartnerAuthorization(getPool(), {
    id: authId,
    buyerUserId: auth.userId,
    reason: String(body.reason ?? ""),
  });
  if (!result.ok) {
    switch (result.reason) {
      case "reason_required":
        routeError(400, EC_INVALID_PARAMS, "撤销授权必须填写不少于 4 个字的原因");
        break;
      case "not_found":
        routeError(404, EC_INVALID_PARAMS, "授权不存在"); break;
      default:
        routeError(409, EC_INVALID_PARAMS, "该授权已经撤销");
    }
  }
  return NextResponse.json({ ok: true });
});

/**
 * POST /api/procurement/projects/[id]/no-award — 开标后无合格报价/不授标关闭
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INVALID_PARAMS,
  EC_RFQ_NOT_FOUND,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import { closeProjectAsNoAward } from "@/lib/services/procurement/no-award";

interface Ctx { params: Promise<{ id: string }>; }

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  let body: Record<string, unknown>;
  try {
    body = await req.json() as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  const result = await closeProjectAsNoAward(getPool(), {
    projectId,
    buyerUserId: auth.userId,
    reason: String(body.reason ?? ""),
  });
  if (!result.ok) {
    switch (result.reason) {
      case "forbidden":
        routeError(403, EC_FORBIDDEN, "无权操作该需求");
        break;
      case "not_found":
        routeError(404, EC_RFQ_NOT_FOUND, "采购需求不存在");
        break;
      case "reason_required":
        routeError(400, EC_INVALID_PARAMS, "流标/不授标必须填写不少于 4 个字的原因");
        break;
      case "not_opened":
        routeError(409, EC_RFQ_STATE_INVALID, "尚未开标，不能做无合格报价关闭");
        break;
      case "award_exists":
        routeError(409, EC_RFQ_STATE_INVALID, "已有授标结果，不能改为流标关闭");
        break;
      default:
        routeError(409, EC_RFQ_STATE_INVALID, "当前状态不能流标关闭");
    }
  }
  return NextResponse.json({ ok: true, status: result.status });
});

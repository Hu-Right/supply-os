/**
 * POST /api/procurement/projects/[id]/confirm-publish
 *
 * 采购方确认发布：仅 approved（平台复核通过、待发布）的 RFQ 可进入；
 * 同事务创建 tender、写公告投影并置 published。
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
import { confirmPublishRfqProject } from "@/lib/services/procurement/tender-review";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const projectId = Number((await params).id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }
  const result = await confirmPublishRfqProject(getPool(), {
    projectId,
    buyerUserId: auth.userId,
  });
  if (!result.ok) {
    switch (result.reason) {
      case "not_found":
        routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
        break;
      case "forbidden":
        routeError(403, EC_FORBIDDEN, "无权操作此项目");
        break;
      case "authorization_required":
        routeError(409, EC_RFQ_STATE_INVALID, "授权书尚未完成核验，不能发布");
        break;
      case "buyer_not_verified":
        routeError(409, EC_RFQ_STATE_INVALID, "采购主体认证已失效，不能发布");
        break;
      case "deadline_passed":
        routeError(409, EC_RFQ_STATE_INVALID, "报价截止时间已过，不能发布");
        break;
      case "publish_blocked":
        routeError(409, EC_RFQ_STATE_INVALID, "发布条件未满足，请刷新后重试");
        break;
      case "version_conflict":
        routeError(409, EC_RFQ_STATE_INVALID, "版本已变化，请刷新后重试");
        break;
      default:
        routeError(409, EC_RFQ_STATE_INVALID, "当前状态不可确认发布");
    }
  }
  return NextResponse.json({
    status: result.status,
    versionNo: result.version,
    ...(result.tenderNo ? { tenderNo: result.tenderNo } : {}),
    ...(result.duplicate ? { duplicate: true } : {}),
  });
});

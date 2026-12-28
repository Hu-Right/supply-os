/**
 * POST /api/procurement/projects/[id]/addenda — 发布 RFQ 补遗/更正
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError, RouteError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INTERNAL_ERROR,
  EC_INVALID_PARAMS,
  EC_RFQ_NOT_FOUND,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import { publishAddendum } from "@/lib/services/procurement/addenda";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  const title = String(body.title ?? "").trim();
  const content = String(body.body ?? "").trim();
  const changeTypeRaw = String(body.changeType ?? "");
  const changeType = changeTypeRaw === "clarification" || changeTypeRaw === "correction" || changeTypeRaw === "major"
    ? changeTypeRaw
    : null;
  if (!changeType) {
    routeError(400, EC_INVALID_PARAMS, "changeType 必须是 clarification、correction 或 major");
  }
  try {
    const result = await publishAddendum(getPool(), {
      projectId,
      buyerUserId: auth.userId,
      title,
      body: content,
      changeType,
      nonSubstantiveAttestation: body.nonSubstantiveAttestation === true,
    });
    if (!result.ok) {
      switch (result.reason) {
        case "forbidden":
          routeError(403, EC_FORBIDDEN, "无权为该需求发布补遗");
          break;
        case "invalid_content":
          routeError(400, EC_INVALID_PARAMS, "补遗标题需 2–120 字，正文需 4–4000 字");
          break;
        case "major_change_requires_republish":
          routeError(409, EC_RFQ_STATE_INVALID, "改变采购范围、供应商资格或评标办法的，不能通过补遗发布；请取消原 RFQ 后重新发布");
          break;
        case "attestation_required":
          routeError(400, EC_INVALID_PARAMS, "发布补遗前必须声明：不改变采购范围、供应商资格和评标办法");
          break;
        case "state_invalid":
          routeError(409, EC_RFQ_STATE_INVALID, "仅报价中的 RFQ 可发布补遗或更正");
          break;
        default:
          routeError(404, EC_RFQ_NOT_FOUND, "采购需求不存在");
      }
    }
    return NextResponse.json({
      ok: true,
      amendmentNo: result.amendmentNo,
      noticeVersion: result.noticeVersion,
      contentHash: result.contentHash,
    });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects/[id]/addenda] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "补遗发布失败，请稍后重试");
  }
});

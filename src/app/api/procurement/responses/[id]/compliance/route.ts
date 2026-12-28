/**
 * POST /api/procurement/responses/[id]/compliance — RFQ 报价符合性审查
 *
 * 只有项目所属采购方可操作；开标后才能审查；通过前必须逐项确认清单，
 * 不通过必须写明原因并把响应排除出最低价比较。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INVALID_PARAMS,
  EC_RFQ_NOT_FOUND,
  EC_RFQ_NOT_OPENED,
  EC_RFQ_RESPONSE_NOT_FOUND,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import { reviewResponseCompliance } from "@/lib/services/procurement/responses";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const responseId = Number(id);
  if (!Number.isFinite(responseId) || responseId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的响应 ID");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  const decision = String(body.decision ?? "") as "pass" | "fail";
  if (decision !== "pass" && decision !== "fail") {
    routeError(400, EC_INVALID_PARAMS, "decision 必须是 pass 或 fail");
  }
  const projectId = Number(body.projectId ?? 0);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "缺少项目 ID");
  }
  const result = await reviewResponseCompliance(getPool(), {
    projectId,
    responseId,
    buyerUserId: auth.userId,
    decision,
    note: body.note == null ? null : String(body.note),
    checklist: body.checklist && typeof body.checklist === "object"
      ? body.checklist as Record<string, unknown>
      : null,
  });
  if (!result.ok) {
    switch (result.reason) {
      case "forbidden":
        routeError(403, EC_FORBIDDEN, "无权审查该项目的响应");
        break;
      case "not_found":
        routeError(404, EC_RFQ_RESPONSE_NOT_FOUND, "响应不存在");
        break;
      case "not_opened":
        routeError(409, EC_RFQ_NOT_OPENED, "尚未开标，不能进行符合性审查");
        break;
      case "checklist_required":
        routeError(400, EC_INVALID_PARAMS, "通过前必须逐项确认符合性审查清单");
        break;
      case "reason_required":
        routeError(400, EC_INVALID_PARAMS, "不通过必须填写原因");
        break;
      default:
        routeError(409, EC_RFQ_STATE_INVALID, "当前响应状态不能进行符合性审查");
    }
  }
  return NextResponse.json({ ok: true, complianceStatus: result.complianceStatus });
});

/**
 * POST /api/procurement/milestones/[id]/transition — 供应商提交节点 / 采购方验收或退回整改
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
import {
  transitionContractMilestone,
  type MilestoneAction,
} from "@/lib/services/procurement/contracts";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const milestoneId = Number((await params).id);
  if (!Number.isFinite(milestoneId) || milestoneId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的履约节点 ID");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  const action = String(body.action ?? "");
  if (!["submit", "accept", "reject", "pay"].includes(action)) {
    routeError(400, EC_INVALID_PARAMS, "action 必须是 submit、accept、reject 或 pay");
  }
  try {
    const result = await transitionContractMilestone(getPool(), {
      milestoneId,
      userId: auth.userId,
      action: action as MilestoneAction,
      note: body.note == null ? undefined : String(body.note),
    });
    if (!result.ok) {
      switch (result.reason) {
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "履约节点不存在");
          break;
        case "forbidden":
          routeError(403, EC_FORBIDDEN, "无权操作该履约节点");
          break;
        case "note_required":
          routeError(400, EC_INVALID_PARAMS, "提交履约说明或退回整改必须填写不少于 4 个字");
          break;
        default:
          routeError(409, EC_RFQ_STATE_INVALID, "当前履约节点或合同状态不允许该操作");
      }
    }
    return NextResponse.json({ id: result.id, status: result.status });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/milestones/[id]/transition] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "履约节点状态更新失败，请稍后重试");
  }
});

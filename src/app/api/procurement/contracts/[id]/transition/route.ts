/**
 * POST /api/procurement/contracts/[id]/transition — 合同发出 / 接受 / 完成 / 取消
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
  transitionContract,
  type ContractAction,
} from "@/lib/services/procurement/contracts";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const contractId = Number((await params).id);
  if (!Number.isFinite(contractId) || contractId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的合同 ID");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  const action = String(body.action ?? "");
  if (!["issue", "accept", "complete", "cancel"].includes(action)) {
    routeError(400, EC_INVALID_PARAMS, "action 必须是 issue、accept、complete 或 cancel");
  }
  try {
    const result = await transitionContract(getPool(), {
      contractId,
      userId: auth.userId,
      action: action as ContractAction,
      reason: body.reason == null ? undefined : String(body.reason),
    });
    if (!result.ok) {
      switch (result.reason) {
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "合同不存在");
          break;
        case "forbidden":
          routeError(403, EC_FORBIDDEN, "无权操作该合同");
          break;
        case "reason_required":
          routeError(400, EC_INVALID_PARAMS, "取消合同必须填写不少于 4 个字的原因");
          break;
        case "milestones_pending":
          routeError(409, EC_RFQ_STATE_INVALID, "仍有未通过验收的履约节点，不能标记履约完成");
          break;
        default:
          routeError(409, EC_RFQ_STATE_INVALID, "当前合同状态不允许该操作");
      }
    }
    return NextResponse.json({ id: result.id, status: result.status });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/contracts/[id]/transition] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "合同状态更新失败，请稍后重试");
  }
});

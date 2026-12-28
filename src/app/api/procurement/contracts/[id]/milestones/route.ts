/**
 * POST /api/procurement/contracts/[id]/milestones — 采购方为履约中的合同新增履约节点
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
import { createContractMilestone } from "@/lib/services/procurement/contracts";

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
  try {
    const result = await createContractMilestone(getPool(), {
      contractId,
      buyerUserId: auth.userId,
      title: String(body.title ?? ""),
      description: body.description == null ? "" : String(body.description),
      dueDate: body.dueDate == null ? null : String(body.dueDate),
      paymentAmount: body.paymentAmount == null ? null : (body.paymentAmount as string | number),
    });
    if (!result.ok) {
      switch (result.reason) {
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "合同不存在");
          break;
        case "forbidden":
          routeError(403, EC_FORBIDDEN, "只有采购方可以新增履约节点");
          break;
        case "state_invalid":
          routeError(409, EC_RFQ_STATE_INVALID, "仅供应商已接受的履约中合同可新增节点");
          break;
        case "payment_exceeds_contract":
          routeError(409, EC_RFQ_STATE_INVALID, "履约节点付款金额合计不能超过合同金额");
          break;
        default:
          routeError(400, EC_INVALID_PARAMS, "节点名称 2–200 字，说明不超过 1000 字，日期格式为 YYYY-MM-DD");
      }
    }
    return NextResponse.json({ id: result.id });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/contracts/[id]/milestones] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "履约节点新增失败，请稍后重试");
  }
});

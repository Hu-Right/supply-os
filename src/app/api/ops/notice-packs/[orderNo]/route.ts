/**
 * PATCH /api/ops/notice-packs/:orderNo — 分配/认领客服
 *
 * body: { assignee?: string }  缺省为当前运营账号昵称（即「我来接手」）。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { requireNoticePackOps } from "@/lib/services/notice-pack/ops-auth";
import { EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";

export const PATCH = withRoute<{ params: Promise<{ orderNo: string }> }>(
  async (req, { params }) => {
    const staff = await requireNoticePackOps(req);
    const { orderNo: raw } = await params;
    const orderNo = decodeURIComponent(raw);
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
    }
    const assignee = (typeof body.assignee === "string" ? body.assignee : "").trim() || staff.label;
    if (!assignee) routeError(400, EC_INVALID_PARAMS, "请填写客服姓名或账号");

    const service = getContext().payment.noticePackService;
    const result = await service.assignOrder(orderNo, assignee, staff.label);
    if (result === "not_found") routeError(404, EC_NOT_FOUND, "订单不存在");
    if (result === "not_assignable") {
      routeError(409, EC_INVALID_PARAMS, "该订单当前状态不可分配（已交付、已退款或未支付）");
    }
    const order = await service.getOpsOrder(orderNo);
    return NextResponse.json({ order });
  },
);

/**
 * GET /api/ops/notice-packs — 运营/客服：单篇资料包订单列表
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { withRoute } from "@/lib/middleware/route-handler";
import { requireNoticePackOps } from "@/lib/services/notice-pack/ops-auth";

export const GET = withRoute(async (req) => {
  const staff = await requireNoticePackOps(req);
  const orders = await getContext().payment.noticePackService.listOpsOrders();
  return NextResponse.json({ orders, staff });
});

/**
 * GET /api/notice-pack-orders — 我的单篇资料包订单（含进度与可下载文档）
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute } from "@/lib/middleware/route-handler";

export const GET = withRoute(async (req) => {
  const auth = await requireUserKeyOrThrow(req);
  const list = await getContext().payment.noticePackService.listUserOrders(auth.userId);
  return NextResponse.json({ list });
});

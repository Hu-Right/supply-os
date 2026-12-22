/**
 * GET /api/notices/:id/pack — 当前用户在该公告上的单篇资料包订单（已支付有效单）
 *
 * @description 仅返回调用者自己的订单（用户侧视图，不含客服联系字段）。
 *              详情页用它判断是否已购买、显示进度和下载入口；未登录 401。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS } from "@/shared/constants/api";

export const GET = withRoute<{ params: Promise<{ id: string }> }>(
  async (req, { params }) => {
    const auth = await requireUserKeyOrThrow(req);
    const { id } = await params;
    const noticeId = Number(id);
    if (!Number.isSafeInteger(noticeId) || noticeId <= 0) {
      routeError(400, EC_INVALID_PARAMS, "无效的公告 ID");
    }
    const order = await getContext().payment.noticePackService.getLatestActiveForUserNotice(
      auth.userId,
      noticeId,
    );
    return NextResponse.json({ order });
  },
);

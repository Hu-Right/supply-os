/**
 * GET /api/notices/:id/preview — 锁定态有限预览
 *
 * @module app/api/notices/[id]/preview/route
 * @description 数据源为新主表 notice；只走一条轻量查询（`noticePreviewViewOf`，notice + platform 名），
 *              不查子表、不取正文。只返回公开元信息，绝不吐正文/联系人/附件。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";
import { noticePreviewViewOf } from "@/lib/services/notice-v2/preview";

export const GET = withRoute<{ params: Promise<{ id: string }> }>(
  async (_req, { params }) => {
    const { id } = await params;
    const noticeId = Number(id);
    if (!noticeId) routeError(400, EC_INVALID_PARAMS, "无效的公告 ID");

    const ctx = getContext();
    const preview = await noticePreviewViewOf(ctx.dbPool, noticeId);
    if (!preview) routeError(404, EC_NOT_FOUND, "公告不存在");

    return NextResponse.json(preview);
  },
);

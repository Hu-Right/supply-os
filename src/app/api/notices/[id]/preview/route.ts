/**
 * GET /api/notices/:id/preview — 锁定态有限预览
 *
 * @module app/api/notices/[id]/preview/route
 * @description 数据源为新主表 notice；只返回公开元信息，绝不吐正文/联系人/附件。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";
import { getNoticeDetailDto } from "@/lib/services/notice-v2/detail";
import type { NoticeCardDto } from "@/types/notice-api";

export const GET = withRoute<{ params: Promise<{ id: string }> }>(
  async (_req, { params }) => {
    const { id } = await params;
    const noticeId = Number(id);
    if (!noticeId) routeError(400, EC_INVALID_PARAMS, "无效的公告 ID");

    const ctx = getContext();
    const detail = await getNoticeDetailDto(ctx.dbPool, noticeId);
    if (!detail) routeError(404, EC_NOT_FOUND, "公告不存在");

    const preview: NoticeCardDto = {
      id: detail.id,
      sourceNoticeId: detail.sourceNoticeId,
      buyerReference: detail.buyerReference,
      titleOrig: detail.titleOrig,
      titleZh: detail.titleZh,
      procurementType: detail.procurementType,
      countryCode: detail.countryCode,
      buyerNameRaw: detail.buyerNameRaw,
      buyerNameZh: detail.buyerNameZh,
      amountValue: detail.amountValue,
      amountCurrency: detail.amountCurrency,
      deadlineAt: detail.deadlineAt,
      deadlinePrecision: detail.deadlinePrecision,
      deadlineState: detail.deadlineState,
      deadlineType: detail.deadlineType,
      deadlineTimezone: detail.deadlineTimezone,
      timezoneSource: detail.timezoneSource,
      publishedAt: detail.publishedAt,
      isOpportunity: detail.isOpportunity,
      platformName: detail.platformName,
      attachments: [],
      contacts: null,
    };
    return NextResponse.json(preview);
  },
);

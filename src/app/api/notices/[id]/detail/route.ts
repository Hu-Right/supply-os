/**
 * GET /api/notices/:id/detail — 公告详情（需认证+解锁）
 *
 * @module app/api/notices/[id]/detail/route
 * @description 2026-12-03 切新主表：主详情只读 notice + notice_doc +
 *              notice_item + notice_requirement + notice_time_point + notice_extract，
 *              返回 NoticeDetailDto（新字段），不再拼 notice_public 的旧视图。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { getNoticeDetailDto } from "@/lib/services/notice-v2/detail";
import { canReadNoticeTranslation } from "@/lib/services/notice-public/translation-access";
import { loadPlatformAliasSnapshot } from "@/lib/services/platform/alias-store";
import { platformInfoWithFallback } from "@/lib/services/platform/resolve";
import { pickDeadlineZoneToken } from "@/shared/utils/notice-datetime/timezone";
import { canAccessNotice } from "@/lib/services/industry-scope";
import { resolveNoticeAccess } from "@/lib/services/notice-access";
import {
  QUALIFICATION_ACCESS_BENEFIT,
  ORIGINAL_FILE_ACCESS_BENEFIT,
  NOTICE_DESCRIPTION_PREVIEW_BENEFIT,
} from "@/lib/services/benefit-matrix";
import { resolveNoticeDescriptionFields } from "@/lib/services/notice-v2/description-preview";
import { buildRestrictedNoticeDetailDto } from "@/lib/services/notice-v2/public-free-view";
import { getPublishedPlatformRfqQuote } from "@/lib/services/procurement/platform-notice";
import { EC_OUT_OF_CATEGORY, EC_INVALID_PARAMS, EC_CONTENT_LOCKED, EC_NOT_FOUND } from "@/shared/constants/api";
import type { NoticeDetailDto } from "@/types/notice-api";

export const GET = withRoute<{ params: Promise<{ id: string }> }>(
  async (req, { params }) => {
    const auth = await requireUserKeyOrThrow(req);

    const { id } = await params;
    const noticeId = Number(id);
    if (!noticeId) routeError(400, EC_INVALID_PARAMS, "无效的公告 ID");

    const ctx = getContext();
    const [allowedByIndustry, access, detail, platformSnap, translationReadable, descriptionPreviewLevel] = await Promise.all([
      canAccessNotice(ctx.dbPool, ctx.benefitSystemRepo, auth.userId, noticeId),
      resolveNoticeAccess({ userId: auth.userId, benefitRepo: ctx.benefitSystemRepo }),
      getNoticeDetailDto(ctx.dbPool, noticeId),
      loadPlatformAliasSnapshot(ctx.dbPool),
      canReadNoticeTranslation(ctx.benefitSystemRepo, auth.userId),
      ctx.benefitSystemRepo.levelForUser(auth.userId, NOTICE_DESCRIPTION_PREVIEW_BENEFIT),
    ]);

    if (!allowedByIndustry) {
      routeError(403, EC_OUT_OF_CATEGORY, "该公告不在您订阅的行业范围内", { outOfCategory: true });
    }
    if (!detail) routeError(404, EC_NOT_FOUND, "公告不存在");

    // 平台 RFQ 公告：不套用外部标讯的行业/会员锁定。
    // 展示数据统一读取 notice 聚合：官方原文用 contentOrig，平台整理/标准字段用抽取结果。
    if (detail.sourceNoticeId.startsWith("OSPR-")) {
      const platformQuote = await getPublishedPlatformRfqQuote(ctx.dbPool, noticeId).catch(() => null);
      if (platformQuote) {
        const platform = platformInfoWithFallback(detail.sourceUrl, platformSnap, detail.platformName);
        const now = Math.floor(Date.now() / 1000);
        const platformDto: NoticeDetailDto = {
          ...detail,
          coreLocked: false,
          platform,
          deadlineTimezone: pickDeadlineZoneToken(detail.deadlineTimezone) || null,
          platformQuote: {
            projectId: platformQuote.projectId,
            canQuote: platformQuote.deadlineAt != null && platformQuote.deadlineAt > now,
            deadlineAt: platformQuote.deadlineAt,
          },
        };
        return NextResponse.json(platformDto);
      }
    }

    if (!access.accessibleByPlan) {
      const [qualificationEntitled, filesEntitled] = await Promise.all([
        ctx.benefitSystemRepo.isEntitled(auth.userId, QUALIFICATION_ACCESS_BENEFIT),
        ctx.benefitSystemRepo.isEntitled(auth.userId, ORIGINAL_FILE_ACCESS_BENEFIT),
      ]);
      // 有采购说明试读权益的登录用户也要能进详情页看到试读片段，
      // 不能因为既无资格条件也无原始文件权益就被 403 拦在门外。
      if (!qualificationEntitled && !filesEntitled && descriptionPreviewLevel < 1) {
        routeError(403, EC_CONTENT_LOCKED, "公告已锁定，请先开通会员", { coreLocked: true });
      }
      const payload = buildRestrictedNoticeDetailDto(detail, {
        qualificationAccess: qualificationEntitled,
        fileAccess: filesEntitled,
        previewLevel: descriptionPreviewLevel,
        translationReadable,
      });
      return NextResponse.json(payload);
    }

    const platform = platformInfoWithFallback(detail.sourceUrl, platformSnap, detail.platformName);
    const descriptionFields = resolveNoticeDescriptionFields({
      contentOrig: detail.contentOrig,
      contentZh: detail.contentZh,
      summaryZh: detail.summaryZh,
      locked: false,
      translationReadable,
      previewLevel: descriptionPreviewLevel,
    });
    const dto: NoticeDetailDto = {
      ...detail,
      coreLocked: false,
      platform,
      deadlineTimezone: pickDeadlineZoneToken(detail.deadlineTimezone) || null,
      contentOrig: descriptionFields.contentOrig,
      contentZh: descriptionFields.contentZh,
      descriptionPreview: descriptionFields.descriptionPreview,
    };
    if (!translationReadable) {
      dto.titleZh = null;
      dto.contentZh = null;
      dto.summaryZh = null;
      dto.summaryEn = null;
    }
    return NextResponse.json(dto);
  },
);

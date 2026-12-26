/**
 * 公开摘要页使用的“免费用户详情视图”投影。
 *
 * 摘要页不是另一套详情：可见信息必须与免费用户打开 /detail 时一致。这里只做
 * 与详情 API 锁定分支相同的数据裁剪，页面再复用 NoticeDetail 组件本身。
 */
import "server-only";
import type { Pool } from "mysql2/promise";
import type { NoticeDetailDto } from "@/types/notice-api";
import type { BenefitSystemRepo } from "@/lib/repos/benefit-system.repo";
import {
  NOTICE_DESCRIPTION_PREVIEW_BENEFIT,
  NOTICE_TRANSLATION_BENEFIT,
  ORIGINAL_FILE_ACCESS_BENEFIT,
  QUALIFICATION_ACCESS_BENEFIT,
} from "@/lib/services/benefit-matrix";
import { getNoticeDetailDto } from "./detail";
import { resolveNoticeDescriptionFields } from "./description-preview";

export interface RestrictedNoticeDetailAccess {
  qualificationAccess: boolean;
  fileAccess: boolean;
  previewLevel: number;
  translationReadable: boolean;
}

/**
 * 与 /api/notices/[id]/detail 的锁定分支同一投影：不泄露完整正文、联系人、
 * 附件、原文链接；只放行免费档权益覆盖的描述试读、资格条件、相似机会。
 */
export function buildRestrictedNoticeDetailDto(
  detail: NoticeDetailDto,
  access: RestrictedNoticeDetailAccess,
): NoticeDetailDto {
  const fields = resolveNoticeDescriptionFields({
    contentOrig: detail.contentOrig,
    contentZh: detail.contentZh,
    summaryZh: detail.summaryZh,
    locked: true,
    translationReadable: access.translationReadable,
    previewLevel: access.previewLevel,
  });
  return {
    ...detail,
    coreLocked: true,
    qualificationAccess: access.qualificationAccess,
    fileAccess: access.fileAccess,
    contentOrig: fields.contentOrig,
    contentZh: fields.contentZh,
    descriptionPreview: fields.descriptionPreview,
    summaryZh: null,
    summaryEn: null,
    contacts: null,
    items: [],
    docs: access.fileAccess ? detail.docs : [],
    requirements: access.qualificationAccess ? detail.requirements : [],
    sourceUrl: access.fileAccess ? detail.sourceUrl : "",
  };
}

/**
 * 读取无付费订阅的免费用户能看到的那一版详情数据。
 *
 * 权限直接读 benefit 矩阵的免费档，不在摘要页复制一套权益常量。当前免费档：
 * notice_view=0、notice_description_preview=1、qualification_access=1、
 * similar_opportunity=1、original_file_access=0、notice_translation=0。
 */
export async function loadPublicFreeNoticeView(
  pool: Pool,
  benefits: BenefitSystemRepo,
  id: number,
): Promise<NoticeDetailDto | null> {
  const [detail, gates, previewLevel] = await Promise.all([
    getNoticeDetailDto(pool, id),
    benefits.resolveGates(null),
    benefits.levelForUser(null, NOTICE_DESCRIPTION_PREVIEW_BENEFIT),
  ]);
  if (!detail) return null;

  const granted = (state: string | undefined): boolean =>
    state === "free" || state === "included";
  const restricted = buildRestrictedNoticeDetailDto(detail, {
    qualificationAccess: granted(gates[QUALIFICATION_ACCESS_BENEFIT]),
    fileAccess: granted(gates[ORIGINAL_FILE_ACCESS_BENEFIT]),
    previewLevel,
    translationReadable: granted(gates[NOTICE_TRANSLATION_BENEFIT]),
  });
  return restricted;
}

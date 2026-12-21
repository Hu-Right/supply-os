/**
 * 详情接口的采购说明付费边界
 *
 * @module lib/services/notice-v2/description-preview
 * @description 免费登录用户只能拿到截断后的采购说明（平台整理 + 官方原文）；
 *              完整正文只在已解锁详情时下发。截断在服务端完成，前端无法绕过。
 */
import type { NoticeDescriptionPreview } from "@/types/notice-api";
import { buildDescriptionPreview } from "@/shared/utils/description-preview";

export interface NoticeDescriptionInput {
  contentOrig: string | null;
  contentZh: string | null;
  summaryZh: string | null;
  /** 是否锁定态（无 notice_view 权益） */
  locked: boolean;
  /** 是否拥有完整译文权益（notice_translation） */
  translationReadable: boolean;
  /** 采购说明试读权益层级（notice_description_preview：0 无 / 1 试读 / 2 完整） */
  previewLevel: number;
}

export interface NoticeDescriptionFields {
  contentOrig: string | null;
  contentZh: string | null;
  descriptionPreview: NoticeDescriptionPreview | null;
}

export function resolveNoticeDescriptionFields(
  input: NoticeDescriptionInput
): NoticeDescriptionFields {
  const originalSource = input.contentOrig ?? "";
  const curatedSource = input.contentZh ?? input.summaryZh ?? "";
  const previewEnabled = input.previewLevel >= 1;

  if (input.locked) {
    return {
      contentOrig: null,
      contentZh: null,
      descriptionPreview: previewEnabled
        ? {
            original: buildDescriptionPreview(originalSource),
            curated: buildDescriptionPreview(curatedSource),
          }
        : null,
    };
  }

  return {
    contentOrig: input.contentOrig,
    contentZh: input.translationReadable ? input.contentZh : null,
    descriptionPreview:
      !input.translationReadable && previewEnabled
        ? {
            original: null,
            curated: buildDescriptionPreview(curatedSource),
          }
        : null,
  };
}

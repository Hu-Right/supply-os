/**
 * 接口 DTO → 现有公告卡展示视图的适配层（客户端）
 *
 * @module features/procurement/api/noticeCardAdapter
 * @description 接口只返回 notice 字段；本层把新字段转成现有 NoticeCard 需要的
 *              展示字段（含旧枚举字符串），页面组件无需改动。
 */
import type { NoticeCardDto } from "@/types/notice-api";
import type { NoticeItem } from "@/types";
import {
  NOTICE_DEADLINE_STATE_LABELS,
  NOTICE_DEADLINE_TYPE_LABELS,
  NOTICE_TIMEZONE_SOURCE_LABELS,
  noticeTypeCodeFromNumbers,
} from "@/shared/utils/notice-v2";
import { toContactViews } from "../utils/contactView";

export function toNoticeItemView(d: NoticeCardDto): NoticeItem {
  return {
    noticePk: d.id,
    noticeId: d.sourceNoticeId,
    reference: d.buyerReference ?? "",
    title: d.titleOrig,
    titleCn: d.titleZh,
    description: null,
    descriptionCn: null,
    contentLevel: null,
    industry: null,
    publishedTs: d.publishedAt,
    deadlineTs: d.deadlineAt,
    deadlineState: NOTICE_DEADLINE_STATE_LABELS[d.deadlineState] ?? "unknown",
    deadlineType: NOTICE_DEADLINE_TYPE_LABELS[d.deadlineType] ?? "unknown",
    deadlineTimezone: d.deadlineTimezone,
    timezoneSource: NOTICE_TIMEZONE_SOURCE_LABELS[d.timezoneSource] ?? null,
    countryCode: d.countryCode,
    countryCodes: null,
    noticeTypeCode: noticeTypeCodeFromNumbers(undefined, d.procurementType, undefined),
    platformName: d.platformName,
    buyerName: d.buyerNameRaw,
    buyerNameCn: d.buyerNameZh,
    estimatedValue: d.amountValue,
    currencyCode: d.amountCurrency,
    contacts: toContactViews(d.contacts),
    attachments: d.attachments as NoticeItem["attachments"],
    externalLinks: [],
    registrationLevel: null,
    beneficiaryCountries: null,
    updatedAt: d.publishedAt,
    isOpportunity: d.isOpportunity ? 1 : 0,
    coreLocked: true,
  };
}

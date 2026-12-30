/**
 * 详情接口 DTO → 现有富详情 UI 的适配层（客户端）
 *
 * @module features/procurement/api/noticeDetailAdapter
 * @description 接口只返回 notice 字段；本层把新字段/数字枚举/子表数组
 *              转成 NoticeDetail 组件当前消费的视图形状，页面组件不改。
 */
import type { NoticeDetailDto, NoticeRequirementDto } from "@/types/notice-api";
import type { NoticeItem, NoticeRequirementItem } from "@/types";
import { toContactViews } from "../utils/contactView";

const TYPE_CODE: Record<number, string> = {
  1: "ITB", 2: "RESTRICTED", 3: "RFQ", 4: "RFP", 5: "RFI", 6: "EOI", 7: "PQ",
  8: "COMPETITIVE", 9: "DIRECT_CONTRACTING", 10: "FRAMEWORK", 11: "AUCTION",
  12: "DESIGN_CONTEST", 13: "OTHER",
};
const DEADLINE_STATE = ["unknown", "known", "placeholder", "typo_suspect"];
const DEADLINE_TYPE = ["unknown", "bid", "award", "info", "site_visit"];
const TIMEZONE_SOURCE = [null, "explicit", "date", "assumed_utc"];
const REG_LEVEL = [null, "basic", "level1", "level2", "level3", "medium", "high", "standard"];
const REQ_TYPE: Record<number, string> = {
  1: "certification", 2: "experience", 3: "financial", 4: "personnel",
  5: "localization", 6: "registration", 7: "technical", 8: "commercial",
  9: "delivery", 10: "submission", 11: "bond", 12: "warranty",
  13: "language", 14: "other",
};
const REQ_IMPORTANCE: Record<number, string> = { 1: "mandatory", 2: "scored", 3: "preferred" };

function toRequirement(r: NoticeRequirementDto): NoticeRequirementItem {
  return {
    seq: r.seq,
    type: REQ_TYPE[r.type] ?? "other",
    importance: REQ_IMPORTANCE[r.importance] ?? "",
    title: r.title,
    ...(r.rawText ? { rawText: r.rawText } : {}),
    confidence: r.confidence,
  };
}

function buildTimeline(d: NoticeDetailDto): Record<string, unknown> | null {
  const byKind = new Map<number, (typeof d.timePoints)[number]>();
  for (const tp of d.timePoints) if (!byKind.has(tp.kind)) byKind.set(tp.kind, tp);
  const questions = byKind.get(1)?.at;
  const siteVisit = byKind.get(2)?.at;
  const award = byKind.get(5)?.at;
  const deliveryRaw = byKind.get(8)?.label ?? null;
  if (questions == null && siteVisit == null && award == null && !deliveryRaw) return null;
  return {
    questionsDeadline: questions ?? null,
    siteVisit: siteVisit ?? null,
    award: award ?? null,
    deliveryRaw,
  };
}

export function toNoticeDetailView(d: NoticeDetailDto): NoticeItem {
  // contacts 是 DB JSON 列：role 可能是数字枚举码、字段可能为 null/非字符串；
  // 统一收敛为展示字符串，避免展示层 .trim() 在非字符串上崩掉整页。
  const contacts = toContactViews(d.contacts);
  return {
    noticePk: d.id,
    noticeId: d.sourceNoticeId,
    sourceUrl: d.sourceUrl || null,
    reference: d.buyerReference ?? "",
    title: d.titleOrig,
    titleCn: d.titleZh,
    description: d.contentOrig,
    descriptionCn: d.contentZh ?? d.summaryZh,
    descriptionPreview: d.descriptionPreview ?? null,
    contentLevel: null,
    industry: d.industryCode,
    publishedTs: d.publishedAt,
    deadlineTs: d.deadlineAt,
    deadlineState: DEADLINE_STATE[d.deadlineState] ?? "unknown",
    deadlineType: DEADLINE_TYPE[d.deadlineType] ?? "unknown",
    deadlineTimezone: d.deadlineTimezone,
    timezoneSource: TIMEZONE_SOURCE[d.timezoneSource] ?? null,
    countryCode: d.countryCode,
    countryCodes: Array.isArray(d.countryCodes) ? (d.countryCodes as string[]) : null,
    noticeTypeCode: TYPE_CODE[d.procurementType] ?? null,
    platformName: d.platform?.zh ?? d.platformName,
    buyerName: d.buyerNameRaw,
    buyerNameCn: d.buyerNameZh,
    estimatedValue: d.amountValue,
    currencyCode: d.amountCurrency,
    contacts,
    attachments: d.docs.map((doc) => ({ name: doc.name ?? undefined, url: doc.url ?? undefined, type: doc.mime ?? undefined })),
    externalLinks: [],
    registrationLevel: REG_LEVEL[d.registrationLevel] ?? null,
    beneficiaryCountries: d.beneficiaryCountries,
    updatedAt: d.publishedAt,
    isOpportunity: d.isOpportunity ? 1 : 0,
    platform: d.platform ?? null,
    platformQuote: d.platformQuote ?? null,
    requirements: d.requirements.map(toRequirement),
    qualificationAccess: d.qualificationAccess,
    fileAccess: d.fileAccess,
    coreLocked: d.coreLocked,
    incoterm: d.incoterm,
    paymentTerms: d.paymentTerms,
    deliveryDaysRequired: d.deliveryDaysRequired,
    contractDurationDays: d.contractDurationDays,
    timeline: buildTimeline(d),
    descriptionOther: "",
    originalDescription: d.contentOrig ?? undefined,
    aiProducts: null,
    aiAnalysis: undefined,
    reportAvailable: false,
    reportUrl: "",
    breakdownFileCount: d.docs.length,
    contactCount: contacts.length,
  };
}

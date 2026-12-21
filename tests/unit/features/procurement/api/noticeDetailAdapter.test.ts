import { describe, it, expect } from "vitest";
import { toNoticeDetailView } from "@/features/procurement/api/noticeDetailAdapter";
import type { NoticeDetailDto } from "@/types/notice-api";

/** 最小 DTO：只填适配层真正读到的字段 */
function dtoWith(contacts: unknown): NoticeDetailDto {
  return {
    id: 966520,
    sourceNoticeId: "68a7c73e",
    sourceUrl: "https://example.com/tender",
    buyerReference: "NEA_DCSD_PMD/ICB-083/84-02",
    titleOrig: "Supply and Delivery of Higher Rating Distribution Transformers",
    titleZh: null,
    contentOrig: "tender body",
    contentZh: null,
    summaryZh: null,
    industryCode: null,
    publishedAt: 1796987700,
    deadlineAt: 1799907300,
    deadlineState: 1,
    deadlineType: 1,
    deadlineTimezone: null,
    timezoneSource: 1,
    countryCode: "NP",
    countryCodes: null,
    procurementType: 1,
    platform: null,
    platformName: "Nepal Electricity Authority",
    buyerNameRaw: "Nepal Electricity Authority",
    buyerNameZh: null,
    amountValue: null,
    amountCurrency: null,
    contacts,
    docs: [],
    registrationLevel: 1,
    beneficiaryCountries: null,
    isOpportunity: 0,
    requirements: [],
    qualificationAccess: false,
    fileAccess: false,
    coreLocked: false,
    incoterm: null,
    paymentTerms: null,
    deliveryDaysRequired: null,
    contractDurationDays: null,
    timePoints: [],
  } as unknown as NoticeDetailDto;
}

describe("noticeDetailAdapter — 联系人归一", () => {
  // 2026-12-14 线上：该公告 contacts[0].role = 1（数字枚举码），详情页渲染崩溃
  it("数字 role / null 字段 → 展示视图为字符串，不把枚举码当角色", () => {
    const view = toNoticeDetailView(
      dtoWith([
        {
          org: "Procurement Management Division, Nepal Electricity Authority",
          name: "Procurement Management Division, Nepal Electricity Authority",
          role: 1,
          email: null,
          phone: null,
          title: null,
          source: 1,
          address: null,
          raw_text: "Durbarmarg, Kathmandu",
        },
      ])
    );
    expect(view.contacts).toHaveLength(1);
    expect(view.contacts?.[0].name).toBe(
      "Procurement Management Division, Nepal Electricity Authority"
    );
    expect(view.contacts?.[0].role).toBe("");
    expect(view.contacts?.[0].email).toBe("");
    expect(view.contactCount).toBe(1);
  });

  it("contacts 非数组 / null → 空列表，不抛错", () => {
    expect(toNoticeDetailView(dtoWith(null)).contacts).toEqual([]);
    expect(toNoticeDetailView(dtoWith('{"role":1}')).contacts).toEqual([]);
  });

  it("descriptionPreview 原样透传给详情视图（免费试读片段）", () => {
    const preview = {
      original: { text: "原始说明前200字", truncated: true },
      curated: { text: "平台整理前200字", truncated: true },
    };
    const view = toNoticeDetailView({
      ...dtoWith([]),
      coreLocked: true,
      contentOrig: null,
      descriptionPreview: preview,
    } as unknown as NoticeDetailDto);
    expect(view.descriptionPreview).toEqual(preview);
  });
});

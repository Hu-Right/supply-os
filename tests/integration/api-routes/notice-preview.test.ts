/**
 * GET /api/notices/[id]/preview 路由集成测试（mock 主表详情读取）。
 *
 * @description 2026-12-03 预览数据源从服务宽表 notice_public 切到主表 notice
 *              （`getNoticeDetailDto`）。本测试随数据源改为 mock notice-v2/detail，
 *              钉住锁定态预览的契约：只返回 camelCase 公开元信息白名单，
 *              正文 / 联系人 / 附件 / 来源 URL 一律不下发（付费墙），且不出现 snake 键。
 *
 *              为什么断言 `platformName` 在、`sourceUrl` 不在：平台名属公告公开元信息
 *              （列表与详情页均展示），而原文链接是解锁后才可见的信息（2026-10-28 口径）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const getNoticeDetailDto = vi.fn();
vi.mock("@/lib/services/notice-v2/detail", () => ({ getNoticeDetailDto }));
vi.mock("@/lib/db/context", () => ({ getContext: () => ({ dbPool: {} }) }));

/** 主表详情 DTO（只列本路由会消费到的字段；其余列不参与预览响应） */
function detailDto(overrides: Record<string, unknown> = {}) {
  return {
    id: 833290,
    sourceNoticeId: "SRC-2026-1",
    buyerReference: "VNĪ 2026/2-17/AK-66",
    sourceUrl: "https://example.com/notice/1",
    titleOrig: "Purchasing and assembly of lathe machinery",
    titleZh: "车床机械采购与组装",
    contentOrig: "PAYWALLED FULL BODY",
    contentZh: "付费正文",
    countryCode: "LV",
    buyerNameRaw: "Valsts nekustamie īpašumi",
    buyerNameZh: "拉脱维亚国家房地产公司",
    platformName: "eis.gov.lv",
    procurementType: 2,
    publishedAt: 1792195200,
    deadlineAt: 1794902400,
    deadlinePrecision: 2,
    deadlineState: 1,
    deadlineType: 1,
    deadlineTimezone: "Europe/Riga",
    timezoneSource: 1,
    amountValue: "1000.00",
    amountCurrency: "EUR",
    isOpportunity: true,
    contacts: [{ a: 1 }],
    ...overrides,
  };
}

async function callPreview(id = "833290", locale?: string) {
  const { GET } = await import("@/app/api/notices/[id]/preview/route");
  const qs = locale ? `?locale=${locale}` : "";
  return GET(new NextRequest(`http://localhost:3000/api/notices/${id}/preview${qs}`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/notices/[id]/preview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("读主表 notice，按白名单返回 camelCase 公开元信息", async () => {
    getNoticeDetailDto.mockResolvedValue(detailDto());

    const res = await callPreview();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(getNoticeDetailDto).toHaveBeenCalledWith(expect.anything(), 833290);
    expect(body).toMatchObject({
      id: 833290,
      sourceNoticeId: "SRC-2026-1",
      buyerReference: "VNĪ 2026/2-17/AK-66",
      titleOrig: "Purchasing and assembly of lathe machinery",
      titleZh: "车床机械采购与组装",
      procurementType: 2,
      countryCode: "LV",
      buyerNameRaw: "Valsts nekustamie īpašumi",
      buyerNameZh: "拉脱维亚国家房地产公司",
      amountValue: "1000.00",
      amountCurrency: "EUR",
      deadlineAt: 1794902400,
      publishedAt: 1792195200,
      isOpportunity: true,
      platformName: "eis.gov.lv",
      attachments: [],
      contacts: null,
    });
  });

  it("守付费墙且遵守命名红线：不吐正文/联系人/附件/来源 URL，不出现 snake 键", async () => {
    getNoticeDetailDto.mockResolvedValue(detailDto());

    const body = await (await callPreview()).json();

    // 付费墙：正文、原文链接绝不外露；联系人/附件以空值占位（见下）
    for (const secret of ["contentOrig", "contentZh", "description", "descriptionCn", "sourceUrl"]) {
      expect(body).not.toHaveProperty(secret);
    }
    expect(body.attachments).toEqual([]);
    expect(body.contacts).toBeNull();

    // 命名红线：响应键一律 camelCase（防将来改用整行 mapper 把 snake 列带出）
    for (const snake of [
      "source_notice_id",
      "buyer_reference",
      "country_code",
      "buyer_name_raw",
      "buyer_name_zh",
      "amount_value",
      "amount_currency",
      "deadline_at",
      "published_at",
      "platform_name",
    ]) {
      expect(body).not.toHaveProperty(snake);
    }
  });

  it("主表查无 → 404", async () => {
    getNoticeDetailDto.mockResolvedValue(null);

    const res = await callPreview("999");

    expect(res.status).toBe(404);
  });
});

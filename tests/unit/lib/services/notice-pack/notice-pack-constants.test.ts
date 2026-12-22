import { describe, it, expect } from "vitest";
import {
  NOTICE_PACK_DOCS,
  NOTICE_PACK_PRICE,
  isNoticePackActiveStatus,
  isNoticePackDocType,
} from "@/shared/constants/notice-pack";

describe("单篇公告资料包常量", () => {
  it("500 元、四个文档、代码唯一", () => {
    expect(NOTICE_PACK_PRICE).toBe(500);
    expect(NOTICE_PACK_DOCS.map((d) => d.code)).toEqual([
      "procurement_detail",
      "website_guide",
      "competitor_research",
      "buyer_analysis",
    ]);
    expect(new Set(NOTICE_PACK_DOCS.map((d) => d.code)).size).toBe(4);
  });

  it("文档类型白名单", () => {
    expect(isNoticePackDocType("buyer_analysis")).toBe(true);
    expect(isNoticePackDocType("unknown")).toBe(false);
  });

  it("已支付有效状态才算已购；待支付/退款不算", () => {
    expect(isNoticePackActiveStatus("awaiting_assignment")).toBe(true);
    expect(isNoticePackActiveStatus("assigned")).toBe(true);
    expect(isNoticePackActiveStatus("in_progress")).toBe(true);
    expect(isNoticePackActiveStatus("delivered")).toBe(true);
    expect(isNoticePackActiveStatus("pending_payment")).toBe(false);
    expect(isNoticePackActiveStatus("refunded")).toBe(false);
  });
});

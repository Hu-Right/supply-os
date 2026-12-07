/**
 * 详情页分享摘要：平台整理优先、缺失回退原文
 * @module tests/unit/features/procurement/components/notice-detail-share
 */
import { describe, it, expect } from "vitest";
import { pickDetailTitle, pickShareDescription } from "@/features/procurement/components/NoticeDetail/utils";

describe("pickShareDescription", () => {
  it("有平台整理时用整理内容，并做空白归一", () => {
    expect(pickShareDescription("  采购  服务器 一批\n交付内罗毕  ", "Server procurement")).toBe(
      "采购 服务器 一批 交付内罗毕",
    );
  });

  it("整理内容为空白时回退原文", () => {
    expect(pickShareDescription("   ", "Original description")).toBe("Original description");
    expect(pickShareDescription(null, "Original description")).toBe("Original description");
  });

  it("两者都没有时返回空串", () => {
    expect(pickShareDescription(undefined, null)).toBe("");
  });

  it("按分享卡长度截断（默认 80 字）", () => {
    const long = "甲".repeat(100);
    expect(pickShareDescription(long, "原文")).toHaveLength(80);
    expect(pickShareDescription(long, "原文", 20)).toHaveLength(20);
  });
});

describe("pickDetailTitle", () => {
  it("平台整理视图用译文标题", () => {
    expect(pickDetailTitle({ showOriginal: false, original: "Medical supplies", translated: "医疗物资采购" })).toBe(
      "医疗物资采购",
    );
  });

  it("官方原文视图回到原文标题", () => {
    expect(pickDetailTitle({ showOriginal: true, original: "Medical supplies", translated: "医疗物资采购" })).toBe(
      "Medical supplies",
    );
  });

  it("两侧缺失时互相兜底", () => {
    expect(pickDetailTitle({ showOriginal: true, original: "", translated: "医疗物资采购" })).toBe("医疗物资采购");
    expect(pickDetailTitle({ showOriginal: false, original: "Medical supplies", translated: null })).toBe(
      "Medical supplies",
    );
    expect(pickDetailTitle({ showOriginal: true, original: "   ", translated: "  " })).toBe("");
  });
});

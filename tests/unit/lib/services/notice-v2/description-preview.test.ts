import { describe, it, expect } from "vitest";
import { resolveNoticeDescriptionFields } from "@/lib/services/notice-v2/description-preview";

const ORIGINAL = "原文说明".repeat(400); // 1600 字
const CURATED = "平台整理".repeat(400); // 1600 字

const base = {
  contentOrig: ORIGINAL,
  contentZh: CURATED,
  summaryZh: "AI 摘要文本",
  locked: true,
  translationReadable: false,
  previewLevel: 1,
};

describe("resolveNoticeDescriptionFields — 详情接口的付费边界", () => {
  it("锁定态 + 试读权益：原文/平台整理都只下发截断片段，不下发完整正文", () => {
    const fields = resolveNoticeDescriptionFields(base);
    expect(fields.contentOrig).toBeNull();
    expect(fields.contentZh).toBeNull();
    expect(fields.descriptionPreview?.original?.text).toHaveLength(500);
    expect(fields.descriptionPreview?.original?.truncated).toBe(true);
    expect(fields.descriptionPreview?.curated?.text).toHaveLength(500);
    expect(fields.descriptionPreview?.curated?.truncated).toBe(true);
    // 完整正文不得从 preview 泄漏
    expect(fields.descriptionPreview?.original?.text).not.toBe(ORIGINAL);
    expect(fields.descriptionPreview?.curated?.text).not.toBe(CURATED);
  });

  it("锁定态 + 无试读权益：不下发任何说明片段", () => {
    const fields = resolveNoticeDescriptionFields({ ...base, previewLevel: 0 });
    expect(fields.contentOrig).toBeNull();
    expect(fields.contentZh).toBeNull();
    expect(fields.descriptionPreview).toBeNull();
  });

  it("已解锁 + 无完整译文（个人档）：官方原文完整，平台整理只给试读", () => {
    const fields = resolveNoticeDescriptionFields({ ...base, locked: false, previewLevel: 1 });
    expect(fields.contentOrig).toBe(ORIGINAL);
    expect(fields.contentZh).toBeNull();
    expect(fields.descriptionPreview?.original).toBeNull();
    expect(fields.descriptionPreview?.curated?.text).toHaveLength(500);
    expect(fields.descriptionPreview?.curated?.truncated).toBe(true);
  });

  it("企业档完整译文：原文与平台整理都完整，不再下发试读片段", () => {
    const fields = resolveNoticeDescriptionFields({
      ...base,
      locked: false,
      translationReadable: true,
      previewLevel: 2,
    });
    expect(fields.contentOrig).toBe(ORIGINAL);
    expect(fields.contentZh).toBe(CURATED);
    expect(fields.descriptionPreview).toBeNull();
  });

  it("平台整理缺失时试读回退到 summaryZh；源文缺失返回 null", () => {
    const fields = resolveNoticeDescriptionFields({
      ...base,
      contentZh: null,
      summaryZh: "AI 摘要文本".repeat(50),
    });
    expect(fields.descriptionPreview?.curated?.text).toContain("AI 摘要文本");
    const empty = resolveNoticeDescriptionFields({
      ...base,
      contentOrig: null,
      contentZh: null,
      summaryZh: null,
    });
    expect(empty.descriptionPreview?.original).toBeNull();
    expect(empty.descriptionPreview?.curated).toBeNull();
  });
});

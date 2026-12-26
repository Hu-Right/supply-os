/**
 * 摘要页的免费视图投影必须与 /detail 锁定分支保持同一边界：
 * 保留免费档的试读/资格/相似机会，不泄露完整正文、联系人、附件或原文外链。
 */
import { describe, expect, it } from "vitest";
import type { NoticeDetailDto } from "@/types/notice-api";
import { buildRestrictedNoticeDetailDto } from "@/lib/services/notice-v2/public-free-view";

const detail = {
  id: 42,
  sourceUrl: "https://source.example/notice/42",
  contentOrig: "O".repeat(1000),
  contentZh: "中".repeat(1000),
  summaryZh: "摘要",
  summaryEn: null,
  contacts: [{ name: "secret contact", email: "secret@example.com" }],
  items: [{ seq: 1, nameZh: "付费标的" }],
  docs: [{ seq: 1, name: "招标文件", url: "https://source.example/file.pdf" }],
  requirements: [{ seq: 1, type: 1, importance: 1, title: "免费资格要求", confidence: 0.9 }],
  sourceNoticeId: "N-42",
} as unknown as NoticeDetailDto;

describe("buildRestrictedNoticeDetailDto", () => {
  it("免费用户只拿到试读与允许的资格字段，不拿到完整正文、联系人、附件和原文外链", () => {
    const locked = buildRestrictedNoticeDetailDto(detail, {
      qualificationAccess: true,
      fileAccess: false,
      previewLevel: 1,
      translationReadable: false,
    });

    expect(locked.coreLocked).toBe(true);
    expect(locked.qualificationAccess).toBe(true);
    expect(locked.fileAccess).toBe(false);
    expect(locked.contentOrig).toBeNull();
    expect(locked.contentZh).toBeNull();
    expect(locked.summaryZh).toBeNull();
    expect(locked.summaryEn).toBeNull();
    expect(locked.contacts).toBeNull();
    expect(locked.items).toEqual([]);
    expect(locked.docs).toEqual([]);
    expect(locked.sourceUrl).toBe("");
    expect(locked.requirements).toEqual(detail.requirements);
    expect(locked.descriptionPreview?.curated?.text.length).toBe(500);
    expect(locked.descriptionPreview?.curated?.truncated).toBe(true);
    expect(locked.descriptionPreview?.original?.text.length).toBe(500);
  });

  it("资格/文件权益未开通时，对应数据也不进入摘要页载荷", () => {
    const locked = buildRestrictedNoticeDetailDto(detail, {
      qualificationAccess: false,
      fileAccess: false,
      previewLevel: 0,
      translationReadable: false,
    });
    expect(locked.requirements).toEqual([]);
    expect(locked.docs).toEqual([]);
    expect(locked.sourceUrl).toBe("");
    expect(locked.descriptionPreview).toBeNull();
  });
});

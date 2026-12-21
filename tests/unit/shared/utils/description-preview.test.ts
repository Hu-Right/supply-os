import { describe, it, expect } from "vitest";
import {
  buildDescriptionPreview,
  DESCRIPTION_PREVIEW_MAX_CHARS,
  DESCRIPTION_PREVIEW_RATIO,
} from "@/shared/utils/description-preview";

describe("buildDescriptionPreview — 采购说明试读截断", () => {
  it("空值/空白返回 null", () => {
    expect(buildDescriptionPreview("")).toBeNull();
    expect(buildDescriptionPreview("   ")).toBeNull();
    expect(buildDescriptionPreview(null)).toBeNull();
    expect(buildDescriptionPreview(undefined)).toBeNull();
  });

  it("短文本按 30% 截断，长文本固定封顶 200 字", () => {
    expect(DESCRIPTION_PREVIEW_RATIO).toBe(0.3);
    expect(DESCRIPTION_PREVIEW_MAX_CHARS).toBe(200);

    const short = "字".repeat(180);
    const shortPreview = buildDescriptionPreview(short)!;
    expect(Array.from(shortPreview.text)).toHaveLength(54);
    expect(shortPreview.truncated).toBe(true);

    const mid = "字".repeat(500);
    expect(Array.from(buildDescriptionPreview(mid)!.text)).toHaveLength(150);

    const long = "字".repeat(2000);
    const longPreview = buildDescriptionPreview(long)!;
    expect(Array.from(longPreview.text)).toHaveLength(200);
    expect(longPreview.truncated).toBe(true);
  });

  it("优先在句末/标点截断，避免截出半句话", () => {
    // 构造 20 句、每句 10 字；60 字处是句号
    const text = "这是第一句话。".repeat(30);
    const preview = buildDescriptionPreview(text, { ratio: 0.3, maxChars: 200 })!;
    const chars = Array.from(preview.text);
    expect(chars.length).toBeLessThanOrEqual(200);
    expect(chars.length).toBeGreaterThanOrEqual(38);
    expect(preview.text.endsWith("。")).toBe(true);
  });

  it("英文在单词边界截断", () => {
    const text = "Procurement of distribution transformers for the national grid ".repeat(20);
    const preview = buildDescriptionPreview(text)!;
    expect(preview.text.length).toBeLessThanOrEqual(200);
    expect(preview.text.endsWith(" ")).toBe(false);
    // 末尾应为完整单词（不是半截）
    expect(preview.text.split(" ").at(-1)).toMatch(/^[A-Za-z]+$/);
  });

  it("极短文本：只显示一部分；单字无法再截则原样返回", () => {
    expect(buildDescriptionPreview("abcdefghij")).toEqual({ text: "abc", truncated: true });
    expect(buildDescriptionPreview("a")).toEqual({ text: "a", truncated: false });
  });

  it("按 code point 计数，不把 emoji 截半", () => {
    const text = "😀".repeat(100);
    const preview = buildDescriptionPreview(text)!;
    expect(Array.from(preview.text)).toHaveLength(30);
    expect(preview.text).toBe("😀".repeat(30));
  });

  it("保留换行并去掉尾部空白", () => {
    const preview = buildDescriptionPreview("第一行\n第二行\n第三行\n".repeat(20))!;
    expect(preview.truncated).toBe(true);
    expect(preview.text.endsWith("\n")).toBe(false);
  });
});

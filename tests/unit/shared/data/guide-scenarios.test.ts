/**
 * 场景页内容完整性（/guides/[slug]）
 * @module tests/unit/shared/data/guide-scenarios
 */
import { describe, it, expect } from "vitest";
import { GUIDE_SCENARIOS, getGuideScenario } from "@/shared/data/guide-scenarios";

describe("GUIDE_SCENARIOS", () => {
  it("5 个场景页，slug 唯一且 URL 安全", () => {
    expect(GUIDE_SCENARIOS).toHaveLength(5);
    const slugs = GUIDE_SCENARIOS.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) {
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });

  it("每页都有完整的「结论—适合/不适合—路径—材料—坑—FAQ—内链」", () => {
    for (const s of GUIDE_SCENARIOS) {
      expect(s.title.length, s.slug).toBeGreaterThan(8);
      expect(s.seoTitle.length, s.slug).toBeGreaterThan(8);
      expect(s.description.length, s.slug).toBeGreaterThan(40);
      expect(s.conclusion.length, s.slug).toBeGreaterThan(20);
      expect(s.forWho.length, s.slug).toBeGreaterThanOrEqual(2);
      expect(s.notForWho.length, s.slug).toBeGreaterThanOrEqual(2);
      expect(s.sections.length, s.slug).toBeGreaterThanOrEqual(4);
      expect(s.materials.length, s.slug).toBeGreaterThanOrEqual(3);
      expect(s.pitfalls.length, s.slug).toBeGreaterThanOrEqual(3);
      expect(s.faqs.length, s.slug).toBeGreaterThanOrEqual(3);
      expect(s.related.length, s.slug).toBeGreaterThanOrEqual(3);
      for (const r of s.related) {
        expect(r.href.startsWith("/"), `${s.slug} → ${r.href}`).toBe(true);
      }
    }
  });

  it("章节标题不重复，更新时间是合法日期", () => {
    for (const s of GUIDE_SCENARIOS) {
      const headings = s.sections.map((x) => x.heading);
      expect(new Set(headings).size, s.slug).toBe(headings.length);
      expect(s.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isFinite(new Date(s.updatedAt).getTime())).toBe(true);
    }
  });

  it("按 slug 能取到页面，未知 slug 返回 undefined", () => {
    expect(getGuideScenario("first-un-tender")?.slug).toBe("first-un-tender");
    expect(getGuideScenario("not-a-real-page")).toBeUndefined();
  });
});

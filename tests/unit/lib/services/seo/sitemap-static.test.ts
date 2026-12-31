/**
 * /sitemap/static.xml 去脏回归（2026-12-31）
 *
 * 背景：审计报告指出 static 片混入了 146 个 ?country= 参数页与 2,000 个模板供应商页，
 * 占 2,173 条中的 2,146 条。它们页面仍可访问，但不应该被主动提交给搜索引擎。
 */
import { describe, expect, it } from "vitest";
import { buildStaticEntries } from "@/lib/services/seo/sitemap-static";
import { SITE_URL } from "@/lib/services/seo/site";
import { GUIDE_SCENARIOS } from "@/shared/data/guide-scenarios";

describe("sitemap static 片去脏", () => {
  it("只保留固定页与指南，不提交国别参数页和供应商页", async () => {
    const entries = await buildStaticEntries();

    expect(entries.some((e) => e.loc.includes("?country="))).toBe(false);
    expect(entries.some((e) => /\/supplier\/\d+/.test(e.loc))).toBe(false);
    expect(entries.length).toBe(22 + GUIDE_SCENARIOS.length);
    expect(entries.some((e) => e.loc === `${SITE_URL}/procurement`)).toBe(true);
    expect(entries.some((e) => e.loc === `${SITE_URL}/guides`)).toBe(true);
    expect(entries.filter((e) => e.loc.includes("/guides/")).length).toBe(
      GUIDE_SCENARIOS.length,
    );
  });

  it("指南带真实 lastmod，固定页不伪造更新时间", async () => {
    const entries = await buildStaticEntries();
    const guideEntries = entries.filter((e) => e.loc.includes("/guides/"));

    expect(guideEntries.some((e) => typeof e.lastmod === "string" && e.lastmod.length > 0)).toBe(
      true,
    );
    expect(entries.filter((e) => e.loc === `${SITE_URL}/`)[0]?.lastmod).toBeUndefined();
  });
});

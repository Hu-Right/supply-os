/**
 * sitemap 静态片去脏 + 按类型拆分回归（2026-12-31）
 *
 * 背景：审计报告指出 static 片混入了 146 个 ?country= 参数页与 2,000 个模板供应商页，
 * 占 2,173 条中的 2,146 条。它们页面仍可访问，但不应该被主动提交给搜索引擎。
 * 同日按类型拆分：固定页 + 指南 → /sitemap/pages.xml，旧 static.xml 301 过去。
 */
import { describe, expect, it } from "vitest";
import { buildStaticEntries } from "@/lib/services/seo/sitemap-static";
import { SITE_URL } from "@/lib/services/seo/site";
import { GUIDE_SCENARIOS } from "@/shared/data/guide-scenarios";
import { GET } from "@/app/sitemap/[shard]/route";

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

describe("sitemap 按类型拆分", () => {
  it("/sitemap/pages.xml 返回固定页 + 指南，旧 static.xml 301 到新地址", async () => {
    const response = await GET(new Request(`${SITE_URL}/sitemap/pages.xml`), {
      params: Promise.resolve({ shard: "pages.xml" }),
    });
    expect(response.status).toBe(200);
    const xml = await response.text();
    expect((xml.match(/<url>/g) ?? []).length).toBe(22 + GUIDE_SCENARIOS.length);
    expect(xml).toContain(`<loc>${SITE_URL}/</loc>`);

    const legacy = await GET(new Request(`${SITE_URL}/sitemap/static.xml`), {
      params: Promise.resolve({ shard: "static.xml" }),
    });
    expect(legacy.status).toBe(301);
    expect(legacy.headers.get("location")).toBe(`${SITE_URL}/sitemap/pages.xml`);
  });

  it("旧公告地址 0.xml / 1.xml 分别 301 到 notices.xml / notices-1.xml", async () => {
    const first = await GET(new Request(`${SITE_URL}/sitemap/0.xml`), {
      params: Promise.resolve({ shard: "0.xml" }),
    });
    expect(first.status).toBe(301);
    expect(first.headers.get("location")).toBe(`${SITE_URL}/sitemap/notices.xml`);

    const second = await GET(new Request(`${SITE_URL}/sitemap/1.xml`), {
      params: Promise.resolve({ shard: "1.xml" }),
    });
    expect(second.status).toBe(301);
    expect(second.headers.get("location")).toBe(`${SITE_URL}/sitemap/notices-1.xml`);
  });
});

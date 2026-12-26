/**
 * SEO metadata：canonical 归属门禁
 *
 * @description 2026-12-05 修复的缺陷：根 layout 曾声明 `alternates.canonical = "/"`，
 *              而 Next 的 metadata 是按字段「浅合并 + 继承」的 —— 页面不写 alternates
 *              就整块继承父级的，于是 7 个仍在 /sitemap/static.xml 里的页面全都输出
 *              `<link rel="canonical" href="https://osneosmart.com/">`，等于告诉搜索引擎
 *              「本页是首页的副本」，与 sitemap 的「请收录本页」直接打架。
 *
 *              本测试钉两件事：
 *              ① 根 layout 不得再声明 canonical（否则新页面会继续被静默吞掉）；
 *              ② 已进 sitemap 静态片的 7 个法律/信任页必须声明 self-canonical。
 *
 *              为什么只断言这 7 页：它们是纯静态页（只依赖 fs 与 SITE_URL），
 *              可以在 jsdom 里直接 import；/procurement、/memebership 等页依赖 DB
 *              上下文，元数据由 E2E 覆盖，不在单测里拉库。
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pageSocialMetadata } from "@/lib/services/seo/site";

const SITE = process.env.SITE_URL?.replace(/\/$/, "") || "https://osneosmart.com";

/** 根 layout 源码（只做文本检查，不 import：它引了 globals.css，jsdom 下无法加载） */
const layoutSource = readFileSync(
  path.resolve(process.cwd(), "src/app/(zh)/layout.tsx"),
  "utf8",
);

/**
 * 进 sitemap 静态片、且此前缺失 canonical 的 7 页。
 *
 * 路径 → 期望 canonical，必须与 `sitemap-static.ts` 的 STATIC_PATHS 逐字一致
 * （sitemap 提交的 URL 与页面声明的 canonical 不一致时，搜索引擎会忽略这次提交）。
 */
interface LoadedPageMetadata {
  metadata?: {
    alternates?: { canonical?: unknown } | null;
    openGraph?: { url?: unknown; title?: unknown; images?: unknown } | null;
    twitter?: { title?: unknown; images?: unknown } | null;
  };
}

const PAGES: Array<[path: string, load: () => Promise<LoadedPageMetadata>]> = [
  ["/terms", () => import("../../../src/app/(zh)/(public)/terms/page")],
  ["/privacy", () => import("../../../src/app/(zh)/(public)/privacy/page")],
  ["/copyright", () => import("../../../src/app/(zh)/(public)/copyright/page")],
  ["/refund-policy", () => import("../../../src/app/(zh)/(public)/refund-policy/page")],
  ["/account-cancellation", () => import("../../../src/app/(zh)/(public)/account-cancellation/page")],
  ["/complaint", () => import("../../../src/app/(zh)/(public)/complaint/page")],
  ["/notice-source", () => import("../../../src/app/(zh)/(public)/notice-source/page")],
  ["/about", () => import("../../../src/app/(zh)/(public)/about/page")],
  ["/rfq", () => import("../../../src/app/(zh)/(public)/rfq/page")],
];

describe("根 layout 不声明站点级 canonical", () => {
  it("metadata 里没有 alternates / canonical 属性（canonical 只能逐页声明）", () => {
    // 抓 layout 的 metadata 对象范围：从 `export const metadata` 到 `export const viewport`
    const start = layoutSource.indexOf("export const metadata");
    const end = layoutSource.indexOf("export const viewport");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // 先剥离整行注释：本文件的修复说明里就引用了 `canonical: "/"` 这种写法，
    // 不剥离会把「解释缺陷的文字」当成缺陷本身（首版就是这么误报的）。
    const codeOnly = layoutSource
      .slice(start, end)
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    expect(codeOnly).not.toMatch(/alternates\s*:/);
    expect(codeOnly).not.toMatch(/canonical\s*:/);
  });

  it("WebSite 结构化数据的语言声明只包含实际可索引的 zh-CN", () => {
    // jsonLd 的 WebSite 对象定义在 viewport 之后，必须查整份 layout 源码。
    expect(layoutSource).toMatch(/inLanguage\s*:\s*\["zh-CN"\]/);
    expect(layoutSource).not.toMatch(/inLanguage\s*:\s*\[[^\]]*"(?:en|fr|es|ru|ar)"/);
  });
});

describe("sitemap 静态片里的法律/信任页声明 self-canonical", () => {
  it.each(PAGES)("%s 的 canonical 指向自身", async (routePath, load) => {
    const mod = await load();
    const canonical = mod.metadata?.alternates?.canonical;
    expect(canonical, `${routePath} 未声明 alternates.canonical`).toBeTruthy();
    expect(String(canonical)).toBe(`${SITE}${routePath}`);
  });

  it("没有任何一页把 canonical 指回站点根（继承陷阱的直接症状）", async () => {
    for (const [routePath, load] of PAGES) {
      const mod = await load();
      const canonical = String(mod.metadata?.alternates?.canonical ?? "");
      expect(canonical, `${routePath} 的 canonical 被指回首页`).not.toBe(`${SITE}/`);
      expect(canonical).not.toBe(SITE);
    }
  });

  it.each(PAGES)("%s 的 Open Graph / Twitter 指向自身且带分享图", async (routePath, load) => {
    const meta = (await load()).metadata;
    expect(String(meta?.openGraph?.url)).toBe(`${SITE}${routePath}`);
    expect(String(meta?.openGraph?.title)).toContain("云境·国际采购平台");
    expect(String(meta?.twitter?.title)).toContain("云境·国际采购平台");
    expect(JSON.stringify(meta?.openGraph?.images)).toContain("og-default");
    expect(JSON.stringify(meta?.twitter?.images)).toContain("og-default");
  });
});

describe("pageSocialMetadata", () => {
  it("按入参路径生成自指分享地址，不回落首页", () => {
    const social = pageSocialMetadata({
      path: "/example",
      title: "示例页",
      description: "示例说明",
    });
    expect(String(social.openGraph?.url)).toBe(`${SITE}/example`);
    expect(String(social.openGraph?.url)).not.toBe(`${SITE}/`);
    expect(String(social.openGraph?.title)).toBe("云境·国际采购平台 | 示例页");
    expect(String(social.twitter?.title)).toBe("云境·国际采购平台 | 示例页");
    expect(JSON.stringify(social.openGraph?.images)).toContain("og-default");
  });
});

describe("公告页发布方引用的是全站实体（GEO 实体图）", () => {
  it("SITE_ENTITY 用 ORGANIZATION_ID 作为 @id，WebSite 有独立 @id", async () => {
    const { SITE_ENTITY, ORGANIZATION_ID, WEBSITE_ID } = await import(
      "@/lib/services/seo/json-ld"
    );
    // publisher 用 ...SITE_ENTITY 展开，@id 必须是根 layout 里那张 Organization 名片的 ID，
    // 否则 AI 看到的是两个匿名实体，拼不出「这条公告 ← 由该法人发布」。
    expect(SITE_ENTITY["@id"]).toBe(ORGANIZATION_ID);
    expect(SITE_ENTITY.name).toBeTruthy();
    expect(WEBSITE_ID).toBeTruthy();
    expect(WEBSITE_ID).not.toBe(ORGANIZATION_ID);
  });
});

/**
 * 投标指南（2026-12-05 新增一级栏目）
 *
 * 钉三件事，都是这个项目踩过的坑：
 * ① self-canonical —— 新页面忘了写就会继承根 layout（已修成不声明，但漏写仍是缺省）；
 * ② og:image —— 页面自己写 openGraph 而不带 images，分享卡就没有图（site.ts 记过这个坑）；
 * ③ 进 sitemap —— 栏目页不进 sitemap 就只能靠导航被发现。
 */
describe("投标指南栏目", () => {
  it("/guides 声明 self-canonical 与 og:image", async () => {
    const mod = await import("../../../src/app/(zh)/(public)/guides/page");
    expect(String(mod.metadata?.alternates?.canonical)).toBe(`${SITE}/guides`);
    const images = mod.metadata?.openGraph?.images;
    expect(images, "/guides 的 openGraph 缺少 images（分享卡会没图）").toBeTruthy();
    expect(JSON.stringify(images)).toContain("og-default");
  }, 15_000);

  it("/guides 进 sitemap 静态片", () => {
    const sitemapSource = readFileSync(
      path.resolve(process.cwd(), "src/lib/services/seo/sitemap-static.ts"),
      "utf8",
    );
    expect(sitemapSource).toContain('"/guides"');
  });
});

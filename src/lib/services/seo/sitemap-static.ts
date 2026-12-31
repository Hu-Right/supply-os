/**
 * 页面 sitemap（/sitemap/pages.xml；2026-12-31 由 /sitemap/static.xml 改名）
 *
 * @module lib/services/seo/sitemap-static
 *
 * @description 固定页面 + 指南。与公告分片分开：
 *              公告分片由快照任务重建（5 万/片），静态片每次请求实时拼装。
 *
 *              2026-12-31 索引收敛（sitemap 去脏）：不再提交 `?country=` 参数页与
 *              模板供应商页 —— 页面仍可访问、仍可被站内链接触达，只是不进 sitemap；
 *              待国别静态路径迁移 / 供应商收录门槛落地后，再按新口径加回。
 *
 *              2026-12-04：移除 `/learning`。学习资料业务已于 2026-11-26 下线
 *              （见 training.repo.ts 注释），页面已删但路径仍留在本表，导致
 *              sitemap 长期对外声明一个 404。固定页 22 → 21。
 *
 *              只输出 loc + lastmod：changefreq/priority 已被 Google 忽略，
 *              写进协议只会增大体积。
 */
import type { SitemapEntry } from "./sitemap-xml";
import { SITE_URL } from "./site";
import { GUIDE_SCENARIOS } from "@/shared/data/guide-scenarios";

const BASE_URL = SITE_URL;

/** 固定入口（含法律与关于页）；/en 已下线，不再出现 */
const STATIC_PATHS = [
  "/",
  "/procurement",
  "/procurement/countries",
  "/procurement/industries",
  "/rfq",
  "/supplier",
  "/award-intelligence",
  "/training",
  "/membership",
  "/services",
  "/guides",
  "/ecosystem",
  "/terms",
  "/privacy",
  "/copyright",
  "/refund-policy",
  "/account-cancellation",
  "/about",
  "/contact",
  "/faq",
  "/notice-source",
  "/complaint",
] as const;

function isoOrNull(v: Date | string | number | null): string | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const d = typeof v === "number" ? new Date(v * 1000) : new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/**
 * 拼装 /sitemap/pages.xml 的全部条目。
 *
 * 只含固定页 + 指南（2026-12-31 起）：国别参数页与供应商页不再提交。
 * 本函数不查库，所以不存在“DB 异常降级为空”的路径。
 */
export async function buildStaticEntries(): Promise<SitemapEntry[]> {
  const pages: SitemapEntry[] = STATIC_PATHS.map((p) => ({ loc: `${BASE_URL}${p}` }));

  // 场景页（/guides/{slug}）：有 /guides 列表入口，内容与「最后核对」日期随数据维护
  const scenarioPages: SitemapEntry[] = GUIDE_SCENARIOS.map((s) => ({
    loc: `${BASE_URL}/guides/${s.slug}`,
    lastmod: isoOrNull(s.updatedAt),
  }));

  return [...pages, ...scenarioPages];
}

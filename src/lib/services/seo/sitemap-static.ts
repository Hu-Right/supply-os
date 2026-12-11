/**
 * 静态 sitemap（/sitemap/static.xml）
 *
 * @module lib/services/seo/sitemap-static
 *
 * @description 固定页面 + 国别入口 + 供应商详情。与公告分片分开：
 *              公告分片由快照任务重建（5 万/片），静态片每次请求实时拼装
 *              （21 个固定页 + ≤200 国别 + ≤2000 供应商，实测 ~0.2 s）。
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
import { fetchSitemapCountries, fetchSitemapSuppliers, fetchSitemapBelts } from "./sitemap-sources";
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
  "/industry-belt",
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

/** 拼装 /sitemap/static.xml 的全部条目（DB 异常时降级为固定页） */
export async function buildStaticEntries(): Promise<SitemapEntry[]> {
  const pages: SitemapEntry[] = STATIC_PATHS.map((p) => ({ loc: `${BASE_URL}${p}` }));

  // 场景页（/guides/{slug}）：有 /guides 列表入口，内容与「最后核对」日期随数据维护
  const scenarioPages: SitemapEntry[] = GUIDE_SCENARIOS.map((s) => ({
    loc: `${BASE_URL}/guides/${s.slug}`,
    lastmod: isoOrNull(s.updatedAt),
  }));

  let countryPages: SitemapEntry[] = [];
  try {
    const countries = await fetchSitemapCountries();
    countryPages = countries.map((c) => ({
      loc: `${BASE_URL}/procurement?country=${encodeURIComponent(c.param)}`,
    }));
  } catch (err) {
    console.error("[sitemap-static] 国别段生成失败，已降级为空:", (err as Error).message);
  }

  let supplierPages: SitemapEntry[] = [];
  try {
    const rows = await fetchSitemapSuppliers();
    supplierPages = rows.map((row) => ({
      loc: `${BASE_URL}/supplier/${row.id}`,
      lastmod: isoOrNull(row.addtime),
    }));
  } catch (err) {
    console.error("[sitemap-static] 供应商段生成失败，已降级为空:", (err as Error).message);
  }

  // 产业带详情（2026-12-11）：名录字典无 lastModified 语义，只出 loc；表缺失时降级为空
  let beltPages: SitemapEntry[] = [];
  try {
    const belts = await fetchSitemapBelts();
    beltPages = belts.map((b) => ({ loc: `${BASE_URL}/industry-belt/${b.id}` }));
  } catch (err) {
    console.error("[sitemap-static] 产业带段生成失败，已降级为空:", (err as Error).message);
  }

  return [...pages, ...scenarioPages, ...countryPages, ...supplierPages, ...beltPages];
}


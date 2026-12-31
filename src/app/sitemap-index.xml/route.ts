/**
 * /sitemap-index.xml — sitemap 索引
 *
 * @description 分片清单以**磁盘上真实存在的快照**为准。
 *
 *              2026-12-04 修：manifest 缺失时曾回退到硬编码的 8 片，而真实片数是 4，
 *              导致索引对外声明了 4 个不存在的分片（4..7）。爬虫抓到它们会触发
 *              深 OFFSET 实时渲染（20–55 s/次）并超时，抓取预算被浪费且累积失败记录。
 *              现在：`manifest.noticeShards` 与磁盘连续文件数取小；manifest 缺失时
 *              直接用磁盘文件数；一片都没有就只提交 `pages.xml`（空预告优于死链接）。
 *
 *              2026-12-31 按类型拆分：固定页 + 指南 → /sitemap/pages.xml；
 *              公告分片 0 → /sitemap/notices.xml，其余 → /sitemap/notices-{id}.xml。
 *
 *              缓存 10 分钟：与 nginx 层叠加，重建快照后最长 10 分钟反映到索引。
 */
import { SITE_URL } from "@/lib/services/seo/site";
import { noticeShardPath, PAGES_SITEMAP_PATH } from "@/lib/services/seo/sitemap-paths";
import {
  countExistingNoticeShards,
  readSitemapManifest,
} from "@/lib/services/seo/sitemap-snapshot";

export const revalidate = 600;

export async function GET() {
  const [manifest, existingShards] = await Promise.all([
    readSitemapManifest(),
    countExistingNoticeShards(),
  ]);

  // 绝不声明不存在的分片。manifest 与磁盘任一方陈旧都取小：
  // 部署清空 runtime/ 后 manifest 可能残留（声明多了 → 死链接），
  // 或新快照写入后 manifest 尚未更新（声明少了 → 少收，但安全）。
  const noticeShards = manifest ? Math.min(manifest.noticeShards, existingShards) : existingShards;
  const ids = Array.from({ length: noticeShards }, (_, i) => i);
  const lastmod = manifest?.generatedAt;

  if (noticeShards === 0) {
    console.warn("[sitemap-index] 公告分片快照不存在，索引仅提交 pages.xml");
  }

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...ids.map(
      (id) => {
        const loc = `${SITE_URL}${noticeShardPath(id)}`;
        return `<sitemap><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</sitemap>`;
      }
    ),
    // pages.xml 的内容随代码发布变化，没有可信的文件更新时间，不伪造 lastmod
    `<sitemap><loc>${SITE_URL}${PAGES_SITEMAP_PATH}</loc></sitemap>`,
    "</sitemapindex>",
  ].join("");

  return new Response(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400",
    },
  });
}

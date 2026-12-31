/**
 * sitemap 路由（2026-12-31 按类型拆分）
 *
 *   /sitemap/pages.xml        固定页 + 指南（27 条，实时拼装）
 *   /sitemap/notices.xml      公告分片 0（读预生成快照）
 *   /sitemap/notices-{id}.xml 公告分片 id（id > 0，多分片预留）
 *
 * 旧地址 301：
 *   /sitemap/static.xml → /sitemap/pages.xml
 *   /sitemap/{id}.xml   → 对应 notices 地址
 *
 * 公告分片读预生成快照（runtime/seo/sitemap/{id}.xml），实测 < 50 ms；
 * 快照缺失（首次部署/文件丢失）时实时渲染一片兜底；
 * 数据库也不可用则返回 503，让爬虫稍后重试——绝不返回空 sitemap
 * （空列表可能被解读为「站点已无 URL」）。
 */
import { getPool } from "@/lib/db/pool";
import { readSitemapManifest, readSitemapShard, renderLiveNoticeShard } from "@/lib/services/seo/sitemap-snapshot";
import { renderUrlset } from "@/lib/services/seo/sitemap-xml";
import { buildStaticEntries } from "@/lib/services/seo/sitemap-static";
import { SITE_URL } from "@/lib/services/seo/site";
import { noticeShardPath, PAGES_SITEMAP_PATH } from "@/lib/services/seo/sitemap-paths";

/** Next 侧响应缓存：10 分钟内同一分片直接复用，nginx 另有一层 */
export const revalidate = 600;

const XML_HEADERS = {
  "content-type": "application/xml; charset=utf-8",
  "cache-control": "public, s-maxage=600, stale-while-revalidate=86400",
} as const;

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ shard: string }> },
): Promise<Response> {
  const { shard } = await ctx.params;

  // 固定页 + 指南
  if (shard === "pages.xml") {
    const entries = await buildStaticEntries();
    return new Response(renderUrlset(entries), { headers: XML_HEADERS });
  }

  // 公告分片：0 → notices.xml，其余 → notices-{id}.xml
  if (shard === "notices.xml") {
    return noticeShardResponse(0);
  }
  const noticeMatch = /^notices-(\d+)\.xml$/.exec(shard);
  if (noticeMatch) {
    const id = Number(noticeMatch[1]);
    if (!Number.isSafeInteger(id) || id < 0) return new Response("Not Found", { status: 404 });
    return noticeShardResponse(id);
  }

  // 旧 sitemap 地址 301 到新地址（此前提交过的 URL 不直接 404）
  if (shard === "static.xml") return redirectTo(PAGES_SITEMAP_PATH);
  const legacyMatch = /^(\d+)\.xml$/.exec(shard);
  if (legacyMatch) {
    const id = Number(legacyMatch[1]);
    if (!Number.isSafeInteger(id) || id < 0) return new Response("Not Found", { status: 404 });
    return redirectTo(noticeShardPath(id));
  }

  return new Response("Not Found", { status: 404 });
}

/** 公告分片响应：优先读快照，缺失时实时渲染兜底；manifest 之外的分片直接 404 */
async function noticeShardResponse(id: number): Promise<Response> {
  const snapshot = await readSitemapShard(id);
  if (snapshot) {
    return new Response(snapshot, { headers: XML_HEADERS });
  }

  // 已有 manifest 时，超出当前分片数说明该片已随可索引集合收缩而消失 → 404，
  // 避免回退实时查询返回空 urlset（旧缓存 URL 会被爬虫当作「本片已无内容」）。
  const manifest = await readSitemapManifest();
  if (manifest && id >= manifest.noticeShards) {
    return new Response("Not Found", { status: 404 });
  }

  // 冷启动兜底：实时渲染；DB 不可用返回 503（不要用空 sitemap 冒充「没有 URL」）
  const live = await renderLiveNoticeShard(getPool(), id);
  if (!live) {
    return new Response("Service Unavailable", {
      status: 503,
      headers: { "retry-after": "300", "cache-control": "no-store" },
    });
  }
  return new Response(live, { headers: XML_HEADERS });
}

function redirectTo(path: string): Response {
  return new Response(null, {
    status: 301,
    headers: { Location: new URL(path, SITE_URL).toString() },
  });
}

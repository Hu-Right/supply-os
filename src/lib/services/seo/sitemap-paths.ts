/**
 * sitemap 对外路径（单一事实源）
 *
 * 2026-12-31 按类型拆分：
 *   - 固定页 + 指南 → /sitemap/pages.xml
 *   - 公告分片 0   → /sitemap/notices.xml
 *   - 公告分片 id>0 → /sitemap/notices-{id}.xml
 */
export const PAGES_SITEMAP_PATH = "/sitemap/pages.xml";

/** 公告分片 id → 对外 URL 路径（0 用 notices.xml，保持常见单分片场景可读） */
export function noticeShardPath(id: number): string {
  return id === 0 ? "/sitemap/notices.xml" : `/sitemap/notices-${id}.xml`;
}

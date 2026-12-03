/**
 * Next.js Proxy — 语言决议 + 公告 404 前置判定
 *
 * @module proxy
 * @description Next.js 16 将 middleware 更名为 proxy（Node.js 运行时，不再支持 edge）。
 *              两件事：
 *              1) 从 cookie `supply_os_locale` 或 Accept-Language 解析语言，写入 `x-locale`
 *                 请求头（Server Component 只能读请求头）；
 *              2) 公告详情页的存在性判定前移：页面正文是流式输出的，等 page 里
 *                 await 完再 notFound()，200 已经随 shell 发出去了（软 404）。
 *                 这里先查一次 notice 主键（2026-12-03 起与 SEO 页同一 id 语义 =
 *                 `notice.id`）；不存在时先尝试按旧 `notice_pk` 解析并 301 到新 id，
 *                 仍解析不到才 rewrite 到 /404 并带 404 状态码。
 *
 *              查询带 10 分钟内存缓存 + 200ms 超时：DB 异常时一律放行（宁可退回软 404，
 *              也不能让公告页整体不可用）。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";

const SUPPORTED_LOCALES = ["zh", "en", "fr", "ru", "es", "ar", "pt"];
const NOTICE_PATH = /^\/procurement\/notice\/([^/]+)\/?$/;

/** 存在性缓存：公告一旦存在/不存在，10 分钟内不重复查库 */
const EXISTS_TTL_MS = 10 * 60 * 1000;
const EXISTS_CACHE_MAX = 5000;
const existsCache = new Map<number, { ok: boolean; exp: number }>();

/** 查公告是否存在；超时或 DB 异常返回 null（调用方放行，不改变原行为） */
async function noticeExists(id: number): Promise<boolean | null> {
  const hit = existsCache.get(id);
  if (hit && hit.exp > Date.now()) return hit.ok;

  try {
    const result = (await Promise.race([
      getPool().query("SELECT 1 AS ok FROM notice WHERE id = ? LIMIT 1", [id]),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("notice-exists-timeout")), 200),
      ),
    ])) as [unknown[], unknown];
    const ok = Array.isArray(result[0]) && result[0].length > 0;
    if (existsCache.size >= EXISTS_CACHE_MAX) existsCache.clear();
    existsCache.set(id, { ok, exp: Date.now() + EXISTS_TTL_MS });
    return ok;
  } catch {
    return null;
  }
}

/** 404 兜底：rewrite 到 /404 并显式设置状态码 */
function notFoundResponse(request: NextRequest): NextResponse {
  return NextResponse.rewrite(new URL("/404", request.url), { status: 404 });
}

/**
 * 旧链接兼容：服务表时代的 URL 是 `notice_pk`（bid_notices.id，最大 17.9 亿），
 * 新主表改用 `notice.id`（1..79 万）。旧链接直接 404 会丢掉已收录的外链，
 * 这里按「源站公告号」回查新 id 并 301：
 *   bid_notices.id → bid_notices.notice_id → notice.source_notice_id → notice.id
 *
 * 歧义说明：旧 pk 里有约 14 万落在新 id 区间（< 79 万），这类 id 会先按新 id 命中，
 * 只有新 id 不存在时才走旧 pk 解析——新 URL 优先，旧链接尽力兼容。
 */
const LEGACY_CACHE_MAX = 5000;
const legacyCache = new Map<number, { id: number | null; exp: number }>();

async function resolveLegacyNoticeId(legacyId: number): Promise<number | null> {
  const hit = legacyCache.get(legacyId);
  if (hit && hit.exp > Date.now()) return hit.id;

  try {
    const result = (await Promise.race([
      getPool().query(
        `SELECT n.id AS id FROM bid_notices b JOIN notice n ON n.source_notice_id = b.notice_id
          WHERE b.id = ? ORDER BY n.id ASC LIMIT 1`,
        [legacyId],
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("legacy-lookup-timeout")), 300),
      ),
    ])) as [Array<{ id: number }>, unknown];
    const rows = Array.isArray(result[0]) ? result[0] : [];
    const id = rows.length > 0 ? Number(rows[0].id) : null;
    if (legacyCache.size >= LEGACY_CACHE_MAX) legacyCache.clear();
    legacyCache.set(legacyId, { id, exp: Date.now() + EXISTS_TTL_MS });
    return id;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── AI 爬虫日志：只记 UA + 路径，落 pm2 日志，供后续分析引用页 ──
  const ua = request.headers.get("user-agent") ?? "";
  if (/GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-Web|PerplexityBot|Google-Extended|CCBot|Bytespider/i.test(ua)) {
    console.log(`[ai-crawler] ${new Date().toISOString()} ${pathname} ${ua.slice(0, 120)}`);
  }

  // ── 公告详情：格式/存在性判定（必须在流式响应开始前）──
  const noticeMatch = pathname.match(NOTICE_PATH);
  if (noticeMatch) {
    const raw = decodeURIComponent(noticeMatch[1]);
    if (!/^\d+$/.test(raw)) return notFoundResponse(request);
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0 || id > 0xffffffff) {
      return notFoundResponse(request);
    }
    const exists = await noticeExists(id);
    if (exists === false) {
      // 旧 pk 链接：301 到新 id，保住已收录外链；解析不到才 404
      const legacyId = await resolveLegacyNoticeId(id);
      if (legacyId && legacyId !== id) {
        return NextResponse.redirect(
          new URL(`/procurement/notice/${legacyId}`, request.url),
          301,
        );
      }
      return notFoundResponse(request);
    }
  }

  // 英文独立站（/en）已按 ADR-0024 下线；按 ADR-0025 §2.1 不再配 308 跳转，旧 URL 一律 404。
  // 这里不再做 URL 前缀判语言——语言只存在于 Cookie，只影响界面文案。
  let locale = request.cookies.get("supply_os_locale")?.value;

  if (!locale || !SUPPORTED_LOCALES.includes(locale)) {
    // fallback: Accept-Language
    const acceptLang = request.headers.get("accept-language");
    if (acceptLang) {
      const primary = acceptLang.split(",")[0]?.trim().split("-")[0]?.toLowerCase();
      if (primary && SUPPORTED_LOCALES.includes(primary)) {
        locale = primary;
      }
    }
  }

  // final fallback: 主要客户为中文用户，默认使用中文
  if (!locale || !SUPPORTED_LOCALES.includes(locale)) {
    locale = "zh";
  }

  // ★ 写入请求头（而非响应头），使 Server Component 可通过 headers() 读取 ★
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-locale", locale);

  const response = NextResponse.next({ request: { headers: requestHeaders } });

  // 组合筛选页（?q=、品目、时间窗、预算、分页…）只保留 follow、不参与索引：
  // 这些 URL 数量无边界，交给搜索引擎只会稀释抓取预算；canonical 已在页面侧归一到 /procurement。
  // 仅 `?country=XX` 单参数是国别入口，仍然可索引（页面有独立 title/description/canonical）。
  if (isFacetedSearch(request.nextUrl)) {
    response.headers.set("X-Robots-Tag", "noindex, follow");
  }

  return response;
}

/** 是否「组合筛选」URL：除单独 country 外的任一筛选参数 */
function isFacetedSearch(url: URL): boolean {
  if (url.pathname !== "/procurement") return false;
  const params = url.searchParams;
  const FACET_KEYS = [
    "q",
    "commodity",
    "notice_type",
    "featured",
    "deadline_from",
    "deadline_to",
    "deadline_within_days",
    "budget_min",
    "budget_max",
    "sort",
    "match_mode",
    "page",
  ];
  if (FACET_KEYS.some((key) => params.has(key))) return true;
  // 多个 country 值（数组）同样是组合筛选
  return params.getAll("country").length > 1;
}

export const config = {
  // matcher 排除 API、_next static files、favicon、assets、fonts
  matcher: ["/((?!api|_next|static|favicon\\.ico|assets|fonts).*)"],
};

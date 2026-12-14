/**
 * GET /api/notices/proxy — 外部附件下载代理
 *
 * @module app/api/notices/proxy/route
 * @description 浏览器 fetch 跨域拉取 UN/DGM 等外部采购附件时，目标服务器通常不返回
 *              CORS 头，导致前端 downloadFile() 网络失败。本端点在服务端代为拉取
 *              外部资源并以 attachment 响应回传，绕过浏览器 CORS 限制。
 *
 *              2026-12-14 改造（线上附件下载失败）：
 *              - 旧实现先把整个响应体读入内存，30s 总超时、50MB 上限；Bolpatra / PNCP
 *                等源站文件在 30s 内拉不完时直接 500，大文件还会 413。
 *              - 现在改为流式透传：连接/响应头超时与「无数据静默超时」分开，收到数据
 *                即重置静默计时，慢速但持续推进的文件可以下完；上限提高到 1GB。
 *              - 模拟浏览器 UA/Referer；202/204、空响应、网页冒充文件改为 502，
 *                让前端回退到原始链接，而不是保存成打不开的 .pdf/.xml。
 *
 *              ⚠️ 安全约束：
 *              - 必须携带有效 JWT（防匿名滥用为开放代理 / SSRF 跳板）
 *              - 仅允许 http/https 协议（拦截 file:// / gopher:// 等）
 *              - 禁止解析到内网 / 回环地址（SSRF 防护）
 */
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS, EC_INTERNAL_ERROR, EC_PROXY_URL_MISSING, EC_PROXY_RESPONSE_TOO_LARGE } from "@/shared/constants/api";

/** 允许代理的外部域名白名单（按需扩展；当前为宽松模式，仅记录不拦截） */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 保留供严格模式启用
const ALLOWED_HOSTS = new Set([
  "www.ungm.org",
  "ungm.org",
  "www.dgm.com",
  "dgm.com",
  "dgmarket.com",
  "www.dgmarket.com",
  "ted.europa.eu",
  "sam.gov",
  "www.sam.gov",
  "pncp.gov.br",
  "www.pncp.gov.br",
  "www.worldbank.org",
  "worldbank.org",
  "www.adb.org",
  "adb.org",
  "www.iadb.org",
  "iadb.org",
  "www.afdb.org",
  "afdb.org",
  "www.ebrd.com",
  "ebrd.com",
]);

/** 默认配置（都可用环境变量覆盖）：连接/响应头 60s、静默 60s、上限 1GB */
const DEFAULT_CONNECT_TIMEOUT_MS = 60_000;
const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function envPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/**
 * SSRF 防护：拒绝内网 / 回环 / 链路本地地址。
 * 仅做基础字符串检测（DNS rebinding 不在本层防御）。
 */
function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") return true;
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  return false;
}

/**
 * 流式透传 + 字节上限 + 静默超时。
 * 静默超时只在「等待下一块数据」期间计时，收到 chunk 就重置；
 * 客户端断开/超限时取消上游请求，避免连接泄漏。
 */
function streamWithIdleTimeout(
  source: ReadableStream<Uint8Array>,
  options: { maxBytes: number; idleTimeoutMs: number; abortUpstream: () => void },
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let received = 0;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const idleTimeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          options.abortUpstream();
          reject(new Error("PROXY_IDLE_TIMEOUT"));
        }, options.idleTimeoutMs);
      });
      try {
        const { done, value } = await Promise.race([reader.read(), idleTimeout]);
        if (timer) clearTimeout(timer);
        if (done) {
          controller.close();
          return;
        }
        received += value.byteLength;
        if (received > options.maxBytes) {
          controller.error(new Error("PROXY_RESPONSE_TOO_LARGE"));
          options.abortUpstream();
          await reader.cancel().catch(() => {});
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        if (timer) clearTimeout(timer);
        controller.error(err);
        await reader.cancel().catch(() => {});
      }
    },
    async cancel(reason) {
      options.abortUpstream();
      await reader.cancel(reason).catch(() => {});
    },
  });
}

export const GET = withRoute(
  async (req) => {
    await requireUserKeyOrThrow(req);

    const { searchParams } = new URL(req.url);
    const targetUrl = searchParams.get("url");
    if (!targetUrl) routeError(400, EC_PROXY_URL_MISSING, "缺少 url 参数");

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      routeError(400, EC_INVALID_PARAMS, "无效的 URL");
    }

    // 协议白名单
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      routeError(400, EC_INVALID_PARAMS, "仅允许 http/https 协议");
    }

    // SSRF 防护
    if (isPrivateHost(parsed.hostname)) {
      routeError(400, EC_INVALID_PARAMS, "不允许访问内网地址");
    }

    // 域名白名单（宽松模式：白名单外的域名也允许，但日志记录）
    // 如需严格模式可取消下方注释：
    // if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    //   routeError(400, EC_INVALID_PARAMS, `不在允许的域名白名单内: ${parsed.hostname}`);
    // }

    const connectTimeoutMs = envPositiveInt("NOTICE_PROXY_CONNECT_TIMEOUT_MS", DEFAULT_CONNECT_TIMEOUT_MS);
    const idleTimeoutMs = envPositiveInt("NOTICE_PROXY_IDLE_TIMEOUT_MS", DEFAULT_IDLE_TIMEOUT_MS);
    const maxBytes = envPositiveInt("NOTICE_PROXY_MAX_BYTES", DEFAULT_MAX_BYTES);

    const controller = new AbortController();
    const connectTimer = setTimeout(() => controller.abort(), connectTimeoutMs);

    // 服务端代为拉取外部资源
    let upstream: Response;
    try {
      upstream = await fetch(targetUrl, {
        headers: {
          "User-Agent": process.env.NOTICE_PROXY_USER_AGENT || BROWSER_USER_AGENT,
          Accept: "*/*",
          "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
          // 让源站返回未压缩字节：避免 fetch 自动解压后 Content-Length 仍是压缩长度
          "Accept-Encoding": "identity",
          Referer: `${parsed.origin}/`,
        },
        redirect: "follow",
        signal: controller.signal,
      });
    } catch (err) {
      console.error("[proxy] 上游拉取失败:", (err as Error).message);
      routeError(502, EC_INTERNAL_ERROR, controller.signal.aborted ? "外部资源拉取超时" : "外部资源拉取失败");
    } finally {
      clearTimeout(connectTimer);
    }

    // 202/204 不是可下载文件（例如 TED 异步生成接口）：明确失败，让前端回退原链接
    if (upstream.status === 202 || upstream.status === 204) {
      await upstream.body?.cancel().catch(() => {});
      routeError(502, EC_INTERNAL_ERROR, "源站暂未生成可下载文件，请稍后重试或打开原始链接");
    }

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      routeError(502, EC_INTERNAL_ERROR, `上游返回 ${upstream.status}`);
    }

    const contentType = upstream.headers.get("Content-Type") || "application/octet-stream";
    const upstreamDisposition = upstream.headers.get("Content-Disposition") || "";
    const contentLengthHeader = upstream.headers.get("Content-Length");
    const contentLength = contentLengthHeader == null ? null : Number(contentLengthHeader);

    // 提前按 Content-Length 拦截超大文件（无长度时由流式计数兜底）
    if (contentLength != null && Number.isFinite(contentLength) && contentLength > maxBytes) {
      await upstream.body?.cancel().catch(() => {});
      routeError(413, EC_PROXY_RESPONSE_TOO_LARGE, `附件超过 ${maxBytes} 字节上限`);
    }
    if (contentLength === 0) {
      await upstream.body?.cancel().catch(() => {});
      routeError(502, EC_INTERNAL_ERROR, "上游返回空文件");
    }
    if (!upstream.body) {
      routeError(502, EC_INTERNAL_ERROR, "上游返回空响应");
    }

    // 常见失败：源站 200 但返回登录页/错误页 HTML。允许真正的 .html 附件，
    // 其余按失败处理，避免把网页保存成 .pdf/.xml 后打不开。
    const isHtml = /^text\/html\b/i.test(contentType);
    if (isHtml) {
      const looksLikeHtmlFile =
        /\.(?:html?|xhtml)$/i.test(parsed.pathname) ||
        /filename\*?=(?:UTF-8'')?[^;]*\.(?:html?|xhtml)\b/i.test(upstreamDisposition);
      if (!looksLikeHtmlFile) {
        await upstream.body.cancel().catch(() => {});
        routeError(502, EC_INTERNAL_ERROR, "源站返回的是网页而不是文件，请打开原始链接查看");
      }
    }

    // 透传 Content-Disposition；若上游缺失则构造 attachment
    const disposition =
      upstreamDisposition ||
      `attachment; filename="${encodeURIComponent(
        parsed.pathname.split("/").pop() || "download",
      )}"`;

    const headers = new Headers({
      "Content-Type": contentType,
      "Content-Disposition": disposition,
      "Cache-Control": "private, max-age=3600",
    });
    // fetch 会自动解压；只有上游未压缩且长度可信时才回传 Content-Length
    if (
      !upstream.headers.get("Content-Encoding") &&
      contentLength != null &&
      Number.isFinite(contentLength) &&
      contentLength > 0
    ) {
      headers.set("Content-Length", String(contentLength));
    }

    const body = streamWithIdleTimeout(upstream.body, {
      maxBytes,
      idleTimeoutMs,
      abortUpstream: () => controller.abort(),
    });
    return new Response(body, { status: 200, headers });
  },
);

/**
 * 统一 HTTP 请求层
 * Unified HTTP Client Layer
 *
 * @module core/http/api-client
 * @description 带 TTL 缓存 + 401 拦截 + API base URL 的统一请求层。
 *              所有 API 请求通过此模块发出，缓存由模块级 Map 统一管理。
 *              Unified request layer with TTL cache, 401 interception, and API base URL.
 */

import { recordApiMetric } from "@/core/perf";
import { emitAppEvent } from "@/core/events";
import {
  DEFAULT_TTL,
  cacheLookup,
  cacheStore,
  dropPendingIf,
  getPending,
  resolveTtl,
  setPending,
} from "./response-cache";
export {
  clearApiCache,
  deleteCachedData,
  getCachedData,
  getCachedTimestamp,
  setCachedData,
} from "./response-cache";
import {
  clearAuthTokens,
  getAuthToken,
  getRefreshToken,
  REFRESH_TOKEN_KEY,
  updateAuthToken,
} from "./auth-token-storage";
import { ApiError, AUTH_NO_REFRESH_RE, toApiError } from "./api-error";
export * from "./auth-token-storage";
export * from "./api-error";

// Next.js 项目使用 NEXT_PUBLIC_ 前缀注入客户端环境变量（审查 F52：
// 原 import.meta.env.VITE_API_BASE_URL 是 Vite 遗留，恒为空串，碰巧同源可用）
const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "";

// ── JWT Token 管理 ──


// ── Token 刷新状态管理 ──
let isRefreshing = false;
let refreshPromise: Promise<string | null> | null = null;

/** 尝试刷新 Access Token（Refresh Token 优先 HttpOnly Cookie，降级 localStorage） */
async function tryRefreshToken(): Promise<string | null> {
  // 避免并发刷新
  if (isRefreshing && refreshPromise) return refreshPromise;
  isRefreshing = true;
  refreshPromise = (async () => {
    try {
      // 降级：cookie 未设置时从 localStorage 读取 refresh token，通过 body 发送（请求体字段按契约用 snake）
      const fallbackRefreshToken = getRefreshToken();
      const res = await fetch("/api/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin", // B2【P1】携带 HttpOnly Refresh Token Cookie
        body: JSON.stringify({ refresh_token: fallbackRefreshToken ?? undefined }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.token) {
        updateAuthToken(data.token);
        // 服务端响应可能携带新 refreshToken（降级存储同步更新）
        if (data.refreshToken) {
          try { window.localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken); } catch { /* */ }
        }
        return data.token as string;
      }
      return null;
    } catch {
      return null;
    } finally {
      isRefreshing = false;
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

/**
 * 并发 GET 去重表（key → 共享中的 Promise）
 *
 * 背景（2026-12-07 账号中心实测）：一个页面会同时挂多个读同一份数据的 hook
 * （布局的身份横幅 + 页面卡片 + 头部会员徽标），/profile 单页冷启动实测打到
 * 14 个 /api 请求、其中 auth/user、notifications、supplier-pool、buyer 各有 2–5 份
 * 重复。重复请求本身不报错，但会抢同一条 SSH 隧道/同一批连接，直接把首屏就绪时间
 * 推高。这里只做「同一 URL 的并发 GET 共享一次网络往返」：
 *   · 不缓存结果——Promise 落地即从表里移除，下一次调用照常重新请求；
 *   · 带 AbortSignal 的请求不参与共享（撤销语义不能被其他调用方劫持）；
 *   · key 含 token / cache 模式 / headers，避免把不同凭据或不同缓存语义的响应串用。
 */
const inflightGets = new Map<string, Promise<unknown>>();

/**
 * 基础请求函数（并发 GET 共享入口）
 * Base request function (in-flight GET de-duplication)
 *
 * @param endpoint - API 端点（相对路径或完整 URL）
 * @param options - 请求配置（支持 body 自动 JSON 序列化）
 * @returns 响应数据
 */
export function api<T>(
  endpoint: string,
  options: Omit<RequestInit, "body"> & { body?: unknown; signal?: AbortSignal; retryOnAuth?: boolean } = {},
): Promise<T> {
  const method = options.method || "GET";
  if (method !== "GET" || options.signal) {
    return performApiRequest<T>(endpoint, options);
  }

  const key = [
    getAuthToken() ?? "",
    endpoint,
    String(options.cache ?? ""),
    JSON.stringify(options.headers ?? {}),
  ].join("|");
  const existing = inflightGets.get(key);
  if (existing) return existing as Promise<T>;

  const promise = performApiRequest<T>(endpoint, options);
  inflightGets.set(key, promise);
  const cleanup = () => {
    if (inflightGets.get(key) === promise) inflightGets.delete(key);
  };
  promise.then(cleanup, cleanup);
  return promise;
}

/** 真正发请求的实现（401 刷新、错误信封解析、指标上报都在这层） */
async function performApiRequest<T>(
  endpoint: string,
  options: Omit<RequestInit, "body"> & { body?: unknown; signal?: AbortSignal; retryOnAuth?: boolean } = {},
): Promise<T> {
  const { body, signal, retryOnAuth, ...init } = options;
  const url = endpoint.startsWith("http") ? endpoint : `${BASE_URL}${endpoint}`;
  const method = init.method || "GET";
  const startTime = performance.now();

  // 自动附加 JWT Access Token
  const authToken = getAuthToken();
  const authHeaders: Record<string, string> = {};
  if (authToken) {
    authHeaders["Authorization"] = `Bearer ${authToken}`;
  }

  // P3-15 安全修复：仅在有 body 时才附加 Content-Type，GET/HEAD 请求不携带无意义的 Content-Type
  // FormData 特殊处理：不设置 Content-Type（浏览器自动添加 boundary），不 JSON.stringify
  const hasBody = body !== undefined;
  const isFormData = body instanceof FormData;
  // 已是字符串的 body 视为调用方已自行序列化，按原文发送。
  // 【血案】旧实现无条件 JSON.stringify：调用方写 `body: JSON.stringify(fields)` 时会被二次编码，
  // 服务端 req.json() 得到的是一个字符串而非对象，所有字段读出来都是 undefined，
  // 报错却显示成「XX 必填」——2026-11-14 采购主体保存即栽在这里（saveBuyer/patchProject/replaceItems 三处）。
  const serializedBody = isFormData || typeof body === "string" ? body : JSON.stringify(body);
  const res = await fetch(url, {
    ...init,
    signal,
    credentials: "same-origin", // B2【P1】同域请求自动携带 HttpOnly Cookie（Refresh Token）
    headers: {
      ...(hasBody && !isFormData ? { "Content-Type": "application/json" } : {}),
      ...authHeaders,
      ...(init.headers as Record<string, string>),
    },
    body: hasBody ? serializedBody : undefined,
  });

  const durationMs = Math.round(performance.now() - startTime);

  // 记录 API 指标
  recordApiMetric({
    endpoint,
    method,
    durationMs,
    cached: false,
    status: res.status,
    timestamp: Date.now(),
  });

  // 401 未授权：区分「认证端点的凭据错误」与「会话过期」——前者直接抛出，
  // 后者走 Token 刷新重试（ADR-0021 §2.1：401 语义恢复的前置）。
  if (res.status === 401) {
    const errBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const businessMessage = errBody.code
      ? ((errBody.message as string) || (errBody.error as string) || "Unauthorized")
      : null;

    // 认证端点豁免：登录/注册/重置的 401 = 凭据错误（如 40013），不是会话过期
    if (AUTH_NO_REFRESH_RE.test(endpoint)) {
      throw toApiError(401, errBody, businessMessage ?? "Unauthorized");
    }

    // 尝试刷新 Token 并重试（无论是否含 code 字段均尝试——requireUserKey 返回的
    // 401 也携带 code: 40042，但本质是 JWT 过期，需要走刷新路径）
    // GET 恒可重试（幂等）；POST 仅在调用方显式标记 retryOnAuth 时重试
    // （如创建会话等安全操作，避免支付类接口重复下单）
    const newToken = await tryRefreshToken();
    const shouldRetry = method === "GET" || retryOnAuth === true;
    if (newToken && shouldRetry) {
      // 用新 Token 重试原请求
      const retryRes = await fetch(url, {
        ...init,
        signal,
        credentials: "same-origin", // B2【P1】重试请求同样携带 HttpOnly Cookie
        headers: {
          ...(hasBody && !isFormData ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${newToken}`,
          ...(init.headers as Record<string, string>),
        },
        body: hasBody ? serializedBody : undefined,
      });
      if (retryRes.ok) return retryRes.json();
      // 刷新成功后仍然 401 = 会话已死（账号被禁用、JWT_SECRET 轮换、多实例密钥不一致）。
      // 【2026-11-29 线上事故】旧实现在此只要响应带业务 code 就直接抛错——而
      // requireUserKeyOrThrow 的 401 恒带 40042「请先登录」，于是
      // clearAuthTokens / unauthorized 这两步永远走不到：localStorage 里的凭据与用户
      // 快照都留着，页面继续显示已登录，铃铛每 60s 轮询一次各 401 一遍，
      // 公告详情页 2s 后兜底成「公告不存在或已下线」，浏览器端无法自愈。
      // 会话不可用时无论有没有业务 code 都必须清凭据。
      if (retryRes.status === 401) {
        clearAuthTokens();
        emitAppEvent("supply-os:unauthorized", { endpoint });
        throw new ApiError(401, businessMessage ?? "Unauthorized");
      }
      const err = (await retryRes.json().catch(() => ({}))) as Record<string, unknown>;
      throw toApiError(retryRes.status, err, `Request failed: ${retryRes.status}`);
    }

    // 刷新失败：Access Token 过期且 Refresh Token 双通道均不可用，
    // 认证会话不可恢复——清除过期凭据并触发全局登出事件。
    clearAuthTokens();
    emitAppEvent("supply-os:unauthorized", { endpoint });
    // 若原始响应含业务 code（如 requireUserKey 的 "请先登录"），透传服务端消息
    if (businessMessage) {
      throw new ApiError(401, businessMessage);
    }
    throw new ApiError(401, "Unauthorized");
  }

  // 其他错误
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    // 后端统一契约（ADR-0021）：{ code, message, error, detail }；err.message 优先于 err.error
    const friendlyMsg = (err.message as string) || (err.error as string) || `Request failed: ${res.status}`;
    // 全局错误日志：便于追踪未覆盖的错误码（审查 F50）
    if (err.code) {
      console.warn(`[api-client] ${method} ${endpoint} → ${res.status} code=${err.code} type=${(err.error as Record<string, unknown>)?.type ?? "-"} message=${friendlyMsg}`);
    } else {
      console.warn(`[api-client] ${method} ${endpoint} → ${res.status} 无错误码 message=${friendlyMsg}`);
    }
    throw toApiError(res.status, err, friendlyMsg);
  }

  return res.json();
}

/**
 * 取受保护文件（GET，返回 Blob）
 *
 * @param endpoint - 文件 URL（相对路径或完整 URL）
 * @description 受保护文件接口要求 `Authorization: Bearer`，而 `<a href>` / `<img src>`
 *              由浏览器直接发起请求、带不上该头（会 401「请先登录」）。
 *              统一用本函数取回 Blob，再由调用方 `URL.createObjectURL` 展示/下载。
 */
export async function apiBlob(
  endpoint: string,
  options: { signal?: AbortSignal } = {},
): Promise<Blob> {
  const url = endpoint.startsWith("http") ? endpoint : `${BASE_URL}${endpoint}`;
  const request = (token: string | null) =>
    fetch(url, {
      method: "GET",
      signal: options.signal,
      credentials: "same-origin",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

  let res = await request(getAuthToken());
  if (res.status === 401) {
    const newToken = await tryRefreshToken();
    if (newToken) res = await request(newToken);
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { code?: number; message?: string; error?: string };
    if (res.status === 401) {
      clearAuthTokens();
      emitAppEvent("supply-os:unauthorized", { endpoint });
    }
    throw new ApiError(res.status, err.message || err.error || `Request failed: ${res.status}`, err.code, err);
  }
  return res.blob();
}

/**
 * 带 TTL 缓存的请求函数
 * Request function with TTL cache
 *
 * @param endpoint - API 端点
 * @param ttl - 缓存有效期（毫秒），默认 5 分钟
 * @param signal - AbortSignal
 * @param force - P1-12 安全修复：强制跳过缓存读取，直接发请求
 * @returns 响应数据（可能来自缓存）
 */
export async function apiCached<T>(
  endpoint: string,
  ttl = DEFAULT_TTL,
  signal?: AbortSignal,
  force = false,
): Promise<T> {
  // P1-4: 根据网络质量动态调整 TTL
  const dynamicTTL = resolveTtl(ttl);

  // P1-12: force 模式跳过缓存读取
  if (!force) {
    const cached = cacheLookup<T>(endpoint, dynamicTTL);
    if (cached) {
      recordApiMetric({
        endpoint,
        method: "GET",
        durationMs: 0,
        cached: true,
        status: 200,
        timestamp: Date.now(),
      });
      return cached.data;
    }
  }

  // 飞行中请求去重：同一端点已有未完成的请求，复用其 Promise
  // P1-13 安全修复：有 signal 的请求不复用，防止 AbortSignal 泄漏给其他调用方
  // 强制刷新必须发起新请求，不能被旧的飞行中请求阻塞。
  const pending = getPending(endpoint);
  if (pending && !signal && !force) {
    return pending.promise as Promise<T>;
  }

  // 发起请求并缓存 Promise，防止并发穿透。
  // force 必须走 performApiRequest 直发：api() 的并发 GET 去重会把它当成
  // 「同一 URL 已有在途请求」而复用旧 Promise，强制刷新就退化成读旧值
  // （tests/unit/core/http/api-client.test.ts「force 不复用仍未完成的旧请求」驻守）。
  const promise = (force
    ? performApiRequest<T>(endpoint, { signal })
    : api<T>(endpoint, { signal })
  ).then((data) => {
    // 共享请求只有仍持有复用记录时才回写，避免晚到的旧响应覆盖强制刷新结果。
    if (signal || getPending(endpoint)?.promise === promise) {
      cacheStore(endpoint, data);
    }
    return data;
  }).finally(() => {
    // 仅清除自己的记录，失败的旧请求和独立 signal 请求不能移除新请求。
    dropPendingIf(endpoint, promise);
  });
  // 只有无 signal 的请求才加入 pending 复用池
  if (!signal) {
    setPending(endpoint, promise);
  }
  return promise;
}


/**
 * 统一文件下载通道：带鉴权拉取 Blob 后触发浏览器保存。
 * 用于 report/附件等 Blob 响应端点（api() 仅支持 JSON，且 <a> 直链无法携带 Bearer）。
 * 文件名优先取 Content-Disposition，缺失时使用 fallbackFileName。
 *
 * 跨域降级策略：外部 URL（如 UN/DGM 采购平台）通常不返回 CORS 头，直接 fetch 会
 * 网络失败。此时自动降级到 /api/notices/proxy 后端代理，由服务端代为拉取后回传。
 */
export async function downloadFile(url: string, fallbackFileName: string): Promise<void> {
  const authToken = getAuthToken();
  const headers: Record<string, string> = authToken
    ? { Authorization: `Bearer ${authToken}` }
    : {};

  let res!: Response;
  let directFetchFailed = false;

  try {
    res = await fetch(url, { headers, credentials: "same-origin" });
    if (!res.ok) throw new ApiError(res.status, `Download failed: ${res.status}`);
  } catch (err) {
    // 跨域 / 网络失败 → 标记降级到后端代理
    directFetchFailed = true;
    // 仅对非网络层异常（如 URL 构造错误）保留日志
    if (!(err instanceof TypeError)) {
      console.warn("[downloadFile] 直接拉取失败，降级到代理:", (err as Error).message);
    }
  }

  // 跨域降级：通过后端代理拉取外部资源（代理自身携带 JWT 鉴权）
  if (directFetchFailed) {
    const proxyUrl = `/api/notices/proxy?url=${encodeURIComponent(url)}`;
    res = await fetch(proxyUrl, {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      credentials: "same-origin",
    });
    if (!res.ok) throw new ApiError(res.status, `Proxy download failed: ${res.status}`);
  }

  const disposition = res.headers.get("Content-Disposition") || "";
  const matched = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const fileName = matched ? decodeURIComponent(matched[1]) : fallbackFileName;
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 延迟释放 Blob URL：部分浏览器在 click() 后异步启动下载，
  // 立即 revokeObjectURL 会导致下载中断或静默失败。
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
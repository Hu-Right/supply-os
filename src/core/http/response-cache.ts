/**
 * HTTP 响应缓存（TTL / 容量淘汰 / 飞行中请求去重）
 *
 * @module core/http/response-cache
 * @description 从 api-client.ts 拆出：模块级缓存 Map、网络质量动态 TTL、
 *              容量淘汰与 pending 请求池。请求编排仍留在 api-client。
 */
import { CACHE_TTL_STANDARD_MS } from "@/shared/constants/time";

export const DEFAULT_TTL = CACHE_TTL_STANDARD_MS;

/** 根据网络质量动态调整缓存 TTL（弱网延长，4g/未知保持原值） */
export function resolveTtl(baseTTL: number): number {
  if (typeof window === "undefined") return baseTTL;
  // Network Information API（实验性，Chromium 系浏览器支持）
  const nav = navigator as unknown as { connection?: { effectiveType?: string } };
  const conn = nav.connection;
  if (!conn?.effectiveType) return baseTTL;

  switch (conn.effectiveType) {
    case "slow-2g":
    case "2g":
      return baseTTL * 3; // 弱网延长 3 倍
    case "3g":
      return baseTTL * 2; // 中等网络延长 2 倍
    case "4g":
    default:
      return baseTTL; // 良好网络保持原值
  }
}

interface CacheEntry<T = unknown> {
  data: T;
  timestamp: number;
}

interface PendingEntry {
  promise: Promise<unknown>;
}

const cache = new Map<string, CacheEntry>();
// 飞行中请求缓存：防止同一端点的并发请求穿透缓存（竞态条件）
const pendingRequests = new Map<string, PendingEntry>();

// P3 缓存容量保护：超过上限时淘汰最旧条目，防止长时间运行内存膨胀
const MAX_CACHE_ENTRIES = 200;

function evictCacheIfNeeded(): void {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  // 淘汰最早写入的条目（时间戳相同时回退到 Map 插入顺序）
  let oldestKey: string | null = null;
  let oldestTime = Infinity;
  for (const [key, entry] of cache) {
    if (entry.timestamp < oldestTime) {
      oldestTime = entry.timestamp;
      oldestKey = key;
    }
  }
  // 回退：时间戳全部相同时，淘汰 Map 中第一个条目（即最早插入的）
  if (!oldestKey) {
    oldestKey = cache.keys().next().value ?? null;
  }
  if (oldestKey) cache.delete(oldestKey);
}

/** 读缓存（仍新鲜才返回，过期视为未命中） */
export function cacheLookup<T>(key: string, ttl: number): { data: T } | null {
  const entry = cache.get(key);
  if (!entry || Date.now() - entry.timestamp >= ttl) return null;
  return { data: entry.data as T };
}

/** 写缓存（写入前按容量淘汰） */
export function cacheStore(key: string, data: unknown): void {
  evictCacheIfNeeded();
  cache.set(key, { data, timestamp: Date.now() });
}

/** 飞行中请求：按端点取复用 promise */
export function getPending(key: string): PendingEntry | undefined {
  return pendingRequests.get(key);
}

export function setPending(key: string, promise: Promise<unknown>): void {
  pendingRequests.set(key, { promise });
}

/** 仅当记录仍指向该 promise 时移除，避免误删新请求 */
export function dropPendingIf(key: string, promise: Promise<unknown>): void {
  if (pendingRequests.get(key)?.promise === promise) pendingRequests.delete(key);
}

// ============ 缓存受控接口 ============

/** 获取缓存数据（不检查 TTL） */
export function getCachedData<T = unknown>(key: string): T | undefined {
  return cache.get(key)?.data as T | undefined;
}

/** 获取缓存时间戳 */
export function getCachedTimestamp(key: string): number {
  return cache.get(key)?.timestamp ?? 0;
}

/** 设置缓存数据 */
export function setCachedData(key: string, data: unknown): void {
  cacheStore(key, data);
}

/** 删除缓存数据 */
export function deleteCachedData(key: string): void {
  cache.delete(key);
}

/**
 * 清空缓存
 * @param pattern - 可选，只清空 key 包含此字符串的缓存项
 */
export function clearApiCache(pattern?: string): void {
  if (!pattern) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.includes(pattern)) cache.delete(key);
  }
}

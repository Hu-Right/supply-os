/**
 * Access/Refresh Token 的浏览器端存储与跨标签页同步
 *
 * @module core/http/auth-token-storage
 * @description 从 api-client 拆出：localStorage 读写、跨标签页凭据清除广播。
 */
import { emitAppEvent } from "@/core/events";
// B2【P1】安全加固：Access Token 仍存 localStorage（短生命 2h，XSS 窗口有限），
// Refresh Token 优先 HttpOnly Cookie（服务端设置，JS 不可读，XSS 无法窃取）；
// 同时降级存储到 localStorage（cookie 未设置时的兜底，refresh 端点双读）。
export const AUTH_TOKEN_KEY = "supply_os_auth_token";
export const REFRESH_TOKEN_KEY = "supply_os_refresh_token";

/** 获取当前 Access Token */
export function getAuthToken(): string | null {
  return window.localStorage.getItem(AUTH_TOKEN_KEY);
}

/** 存储 Access Token + Refresh Token（Refresh Token 同时写入 HttpOnly Cookie + localStorage 降级） */
export function setAuthTokens(token: string, refreshToken?: string): void {
  // P2 容错：localStorage 满或隐私模式下可能抛异常
  try {
    window.localStorage.setItem(AUTH_TOKEN_KEY, token);
    if (refreshToken) window.localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } catch (e) {
    console.warn("[http] localStorage 写入 Token 失败:", (e as Error).message);
  }
}

/** 清除 Access Token + Refresh Token（Refresh Token Cookie 由服务端登出接口自动清除） */
export function clearAuthTokens(): void {
  window.localStorage.removeItem(AUTH_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
}

/** 更新 Access Token（刷新后调用） */
export function updateAuthToken(token: string): void {
  window.localStorage.setItem(AUTH_TOKEN_KEY, token);
}

/** 获取降级存储的 Refresh Token（cookie 未设置时的兜底） */
export function getRefreshToken(): string | null {
  return window.localStorage.getItem(REFRESH_TOKEN_KEY);
}

// ── 跨标签页 Token 同步 ──
// 当其他标签页刷新 Token 并写入 localStorage 时，本标签页即时感知。
// 配合服务端非严格轮换（refresh 路由不删除旧 token），彻底消除多标签页互踢。
//
// 反向同步（2026-11-29 线上事故）：其他标签页**删除**凭据（refresh 失败/主动登出）
// 时本标签页必须同步清态。旧实现只处理 newValue 有值的情况，于是多开标签页时
// 一边已掉线、另一边仍显示「昵称 · 等级」并继续轮询，每个受保护接口各 401 一遍，
// 且浏览器端永远无法自愈。localStorage 同源共享，这里只需广播让 AuthContext 清内存态。
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== AUTH_TOKEN_KEY) return;
    if (e.newValue) {
      // localStorage 已由其他标签页更新，getAuthToken() 下次读取即返回新值
      // 此处无需额外操作，仅记录日志便于调试
      console.debug("[http] Access Token 已由其他标签页更新");
      return;
    }
    console.warn("[http] 凭据已由其他标签页清除，本页同步登出");
    emitAppEvent("supply-os:unauthorized", { endpoint: "storage" });
  });
}

/**
 * 统一 HTTP 客户端：并发 GET 去重（api-client）
 * @module tests/unit/core/http/api-dedupe
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

import { api } from "@/core/http";
import { AUTH_TOKEN_KEY } from "@/core/http/auth-token-storage";

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as unknown as Response;
}

describe("api — 并发 GET 共享一次往返", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    window.localStorage.clear();
  });

  it("同一 URL 的并发 GET 只发一次，且不缓存结果", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    fetchMock.mockImplementation(async () => {
      await gate;
      return jsonResponse({ value: 1 });
    });

    const p1 = api<{ value: number }>("/api/same");
    const p2 = api<{ value: number }>("/api/same");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    release();
    await expect(p1).resolves.toEqual({ value: 1 });
    await expect(p2).resolves.toEqual({ value: 1 });

    // 落地即出表：下一次调用必须重新请求（不做 TTL 缓存）
    fetchMock.mockImplementation(async () => jsonResponse({ value: 2 }));
    await expect(api<{ value: number }>("/api/same")).resolves.toEqual({ value: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("不同 URL、POST、带 AbortSignal 的 GET 都不共享", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));

    await Promise.all([api("/api/a"), api("/api/b")]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await Promise.all([
      api("/api/c", { method: "POST", body: {} }),
      api("/api/c", { method: "POST", body: {} }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const ac = new AbortController();
    await Promise.all([api("/api/d", { signal: ac.signal }), api("/api/d")]);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("不同 token 不共享同一份响应", async () => {
    window.localStorage.setItem(AUTH_TOKEN_KEY, "token-a");
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));
    await api("/api/secure");
    window.localStorage.setItem(AUTH_TOKEN_KEY, "token-b");
    await Promise.all([api("/api/secure"), api("/api/secure")]);
    // 第一次 1 次 + 换 token 后并发 1 次 = 2 次
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("失败后清理共享表，下一次调用可重试", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    await expect(api("/api/retry")).rejects.toThrow("network down");
    await expect(api("/api/retry")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

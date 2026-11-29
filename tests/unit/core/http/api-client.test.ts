import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, apiBlob, apiCached, clearApiCache, getCachedData, setCachedData, setAuthTokens } from "@/core/http/api-client";
import { onAppEvent } from "@/core/events";

vi.mock("@/core/perf", () => ({ recordApiMetric: vi.fn() }));

function deferredResponse() {
  let resolve!: (response: Response) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    promise,
    resolve: (data: unknown) => resolve(Response.json(data)),
    reject,
  };
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  clearApiCache();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  clearApiCache();
  vi.unstubAllGlobals();
});

describe("api body 序列化", () => {
  it("对象 body 只序列化一次", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await api("/api/procurement/buyer", { method: "PUT", body: { orgName: "111" } });
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"orgName":"111"}');
  });

  it("调用方已序列化的字符串 body 按原文发送，不二次编码", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await api("/api/procurement/buyer", { method: "PUT", body: JSON.stringify({ orgName: "111" }) });
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"orgName":"111"}');
  });
});

describe("apiBlob 受保护文件", () => {
  it("携带 Authorization 头并返回 Blob", async () => {
    setAuthTokens("token-abc");
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([97, 98, 99]), { status: 200 }));
    const blob = await apiBlob("/api/user/enterprise/license/license_6_1.png");
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: "Bearer token-abc" });
    expect(blob.size).toBe(3);
  });

  it("401 且无法刷新时抛业务错误，不再静默返回空文件", async () => {
    setAuthTokens("expired");
    fetchMock.mockResolvedValueOnce(
      Response.json({ code: 40042, message: "请先登录" }, { status: 401 }),
    );
    await expect(apiBlob("/api/user/enterprise/license/license_6_1.png")).rejects.toMatchObject({
      status: 401,
      message: "请先登录",
    });
  });
});

describe("apiCached 强制刷新与请求隔离", () => {
  it("普通请求复用有效缓存", async () => {
    setCachedData("/api/cache-hit", { version: 1 });
    await expect(apiCached("/api/cache-hit")).resolves.toEqual({ version: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("普通并发请求只发起一次 fetch", async () => {
    const response = deferredResponse();
    fetchMock.mockReturnValueOnce(response.promise);
    const first = apiCached("/api/deduplicate");
    const second = apiCached("/api/deduplicate");
    response.resolve({ version: 1 });
    await expect(Promise.all([first, second])).resolves.toEqual([{ version: 1 }, { version: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("force 跳过已完成的缓存", async () => {
    setCachedData("/api/force-cache", { version: 1 });
    fetchMock.mockResolvedValueOnce(Response.json({ version: 2 }));
    await expect(apiCached("/api/force-cache", undefined, undefined, true)).resolves.toEqual({ version: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("force 不复用仍未完成的旧请求", async () => {
    const oldResponse = deferredResponse();
    const freshResponse = deferredResponse();
    fetchMock.mockReturnValueOnce(oldResponse.promise).mockReturnValueOnce(freshResponse.promise);
    const oldRequest = apiCached("/api/force-pending");
    const freshRequest = apiCached("/api/force-pending", undefined, undefined, true);
    oldResponse.resolve({ version: 1 });
    freshResponse.resolve({ version: 2 });
    const results = await Promise.all([oldRequest, freshRequest]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(results).toEqual([{ version: 1 }, { version: 2 }]);
  });

  it("强制刷新完成后，晚到的旧响应不能覆盖新缓存", async () => {
    const oldResponse = deferredResponse();
    const freshResponse = deferredResponse();
    fetchMock.mockReturnValueOnce(oldResponse.promise).mockReturnValueOnce(freshResponse.promise);
    const oldRequest = apiCached("/api/force-latest");
    const freshRequest = apiCached("/api/force-latest", undefined, undefined, true);
    try {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      freshResponse.resolve({ version: 2 });
      await freshRequest;
    } finally {
      oldResponse.resolve({ version: 1 });
      freshResponse.resolve({ version: 2 });
      await Promise.all([oldRequest, freshRequest]);
    }
    expect(getCachedData("/api/force-latest")).toEqual({ version: 2 });
  });

  it.each(["成功", "失败"])("旧请求%s不应清除仍在进行的强制刷新", async (outcome) => {
    const oldResponse = deferredResponse();
    const freshResponse = deferredResponse();
    fetchMock.mockReturnValueOnce(oldResponse.promise).mockReturnValueOnce(freshResponse.promise);
    const endpoint = `/api/force-cleanup-${outcome}`;
    const oldRequest = apiCached(endpoint).catch((error: unknown) => error);
    const freshRequest = apiCached(endpoint, undefined, undefined, true);
    let follower: Promise<unknown> | undefined;
    try {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      if (outcome === "成功") oldResponse.resolve({ version: 1 });
      else oldResponse.reject(new Error("旧请求失败"));
      await oldRequest;
      follower = apiCached(endpoint);
      freshResponse.resolve({ version: 2 });
      await expect(follower).resolves.toEqual({ version: 2 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      oldResponse.resolve({ version: 1 });
      freshResponse.resolve({ version: 2 });
      await Promise.allSettled([oldRequest, freshRequest, follower]);
    }
  });

  it("带 signal 的请求独立执行，不清除普通请求的复用记录", async () => {
    const sharedResponse = deferredResponse();
    const isolatedResponse = deferredResponse();
    fetchMock.mockReturnValueOnce(sharedResponse.promise).mockReturnValueOnce(isolatedResponse.promise);
    const shared = apiCached("/api/signal-isolation");
    const controller = new AbortController();
    const isolated = apiCached("/api/signal-isolation", undefined, controller.signal);
    isolatedResponse.resolve({ version: 1 });
    await isolated;
    clearApiCache();
    const follower = apiCached("/api/signal-isolation");
    sharedResponse.resolve({ version: 2 });
    const results = await Promise.allSettled([shared, follower]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(results).toEqual([
      { status: "fulfilled", value: { version: 2 } },
      { status: "fulfilled", value: { version: 2 } },
    ]);
    expect(fetchMock.mock.calls[1]?.[1]?.signal).toBe(controller.signal);
  });
});

/**
 * 2026-11-29 线上事故回归：会话已死时必须清凭据。
 *
 * 旧行为：刷新成功后重试仍 401，只要响应带业务 code（requireUserKey 的 40042 恒带）
 * 就直接抛错，clearAuthTokens / unauthorized 分支永远走不到。结果是 localStorage
 * 里的凭据与用户快照都留着——页面显示「昵称 · 等级」、铃铛 60s 轮询各 401 一遍、
 * 公告详情页兜底成「公告不存在或已下线」，浏览器端无法自愈。
 */
describe("401 会话已死的收尾", () => {
  it("刷新成功但重试仍 401：清凭据并广播登出，不留僵尸会话", async () => {
    const unauthorized = vi.fn();
    const off = onAppEvent("supply-os:unauthorized", unauthorized);
    try {
      setAuthTokens("expired-access", "stale-refresh");
      fetchMock
        // ① 原请求：access 过期
        .mockResolvedValueOnce(Response.json({ code: 40042, message: "请先登录" }, { status: 401 }))
        // ② refresh 成功（换了新 token）
        .mockResolvedValueOnce(
          Response.json({ success: true, token: "fresh-access", refreshToken: "fresh-refresh" }),
        )
        // ③ 重试仍 401：密钥轮换 / 账号禁用 / 多实例密钥不一致
        .mockResolvedValueOnce(Response.json({ code: 40042, message: "请先登录" }, { status: 401 }));

      await expect(api("/api/notifications?page_size=5")).rejects.toMatchObject({
        status: 401,
        message: "请先登录",
      });

      expect(window.localStorage.getItem("supply_os_auth_token")).toBeNull();
      expect(window.localStorage.getItem("supply_os_refresh_token")).toBeNull();
      expect(unauthorized).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it("其他标签页清掉凭据（storage 事件 newValue=null）时，本页同步广播登出", () => {
    const unauthorized = vi.fn();
    const off = onAppEvent("supply-os:unauthorized", unauthorized);
    try {
      window.localStorage.setItem("supply_os_auth_token", "some-token");
      window.dispatchEvent(new StorageEvent("storage", { key: "supply_os_auth_token", newValue: null }));
      expect(unauthorized).toHaveBeenCalledTimes(1);

      // 写入新值（正常的跨页刷新同步）不应触发登出
      window.dispatchEvent(new StorageEvent("storage", { key: "supply_os_auth_token", newValue: "rotated" }));
      expect(unauthorized).toHaveBeenCalledTimes(1);
    } finally {
      off();
      window.localStorage.removeItem("supply_os_auth_token");
    }
  });
});

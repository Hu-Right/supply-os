/**
 * /api/system/icp 的 wire 契约取证（命名红线② B 组收敛）。
 *
 * 端点用模块级缓存 + 整块透出，静态面看不见键；本文件钉住：
 *   ① icp 不再把内部缓存时间戳 ts 送上网；
 *   ② 缓存命中分支与首次分支给出同一个形状。
 * 页脚 social links 已移到 shared/layout/footer-social-links.ts 静态常量，不再有 `/api/system/links` 端点。
 * 全程假 repo，不连库。
 */
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const { getIcpBah } = vi.hoisted(() => ({
  getIcpBah: vi.fn(),
}));

vi.mock("@/lib/db/context", () => ({
  getContext: () => ({ systemRepo: { getIcpBah } }),
}));

const req = (path: string) => new NextRequest(`http://localhost:3000${path}`);

/** 路由带模块级缓存：每个用例重新装载模块，免得用例之间互相污染缓存态 */
async function loadIcpRoute() {
  vi.resetModules();
  return (await import("@/app/api/system/icp/route")).GET;
}

describe("GET /api/system/icp", () => {
  it("首次查询只出 bah；内部缓存时间戳 ts 不上网", async () => {
    getIcpBah.mockResolvedValue("京ICP备2026-test号");
    const GET = await loadIcpRoute();
    const body = await (await GET(req("/api/system/icp"), {} as never)).json();

    expect(body).toEqual({ bah: "京ICP备2026-test号" });
    expect("ts" in body).toBe(false);
  });

  it("缓存命中分支同样只出 bah（上一版这里 json(icpCache) 会把 ts 一起送出）", async () => {
    getIcpBah.mockResolvedValue("京ICP备2026-test号");
    const GET = await loadIcpRoute();
    await GET(req("/api/system/icp"), {} as never);

    // 第二次命中缓存：即便库里查不到也必须给出同一个形状
    getIcpBah.mockRejectedValue(new Error("db down"));
    const body = await (await GET(req("/api/system/icp"), {} as never)).json();
    expect(body).toEqual({ bah: "京ICP备2026-test号" });
    expect([...Object.keys(body)]).toEqual(["bah"]);
  });

  it("查库异常 → 降级空备案号，仍只有 bah 一个键", async () => {
    getIcpBah.mockRejectedValue(new Error("db down"));
    const GET = await loadIcpRoute();
    const body = await (await GET(req("/api/system/icp"), {} as never)).json();
    expect(body).toEqual({ bah: "" });
  });
});

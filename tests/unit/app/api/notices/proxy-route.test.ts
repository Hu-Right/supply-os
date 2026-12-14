/**
 * 附件下载代理：流式透传、超时/上限、失败语义回归
 *
 * 背景（2026-12-14）：线上附件下载失败——旧代理整包读内存、30s 总超时、50MB 上限，
 * 慢源站/大文件直接 500/413；202/HTML 错误页还会被当成 200 文件保存。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireUserKey: vi.fn(),
  fetchMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/middleware/auth", () => ({
  requireUserKeyOrThrow: mocks.requireUserKey,
}));

import { GET } from "@/app/api/notices/proxy/route";

const proxyReq = (url: string) =>
  new NextRequest(`http://localhost:3000/api/notices/proxy?url=${encodeURIComponent(url)}`);

const PDF_BYTES = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]); // "%PDF-1.7"

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUserKey.mockResolvedValue({ userId: 7 });
  vi.stubGlobal("fetch", mocks.fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/notices/proxy", () => {
  it("流式透传文件：保留 Content-Type / Content-Disposition，并按浏览器特征回源", async () => {
    mocks.fetchMock.mockResolvedValue(
      new Response(PDF_BYTES, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="tender.pdf"',
          "Content-Length": String(PDF_BYTES.length),
        },
      }),
    );

    const res = await GET(proxyReq("https://files.example.com/tender.pdf"));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="tender.pdf"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF_BYTES);

    const [calledUrl, init] = mocks.fetchMock.mock.calls[0];
    expect(calledUrl).toBe("https://files.example.com/tender.pdf");
    expect(init.headers["User-Agent"]).toMatch(/^Mozilla\/5\.0/);
    expect(init.headers.Referer).toBe("https://files.example.com/");
    expect(init.headers["Accept-Encoding"]).toBe("identity");
  });

  it("上游 202（异步生成）→ 502，不返回空文件冒充成功", async () => {
    mocks.fetchMock.mockResolvedValue(
      new Response("", { status: 202, headers: { "Content-Type": "text/html" } }),
    );
    const res = await GET(proxyReq("https://ted.europa.eu/en/notice/846801-2026/xml"));
    expect(res.status).toBe(502);
    expect((await res.json()).message).toContain("暂未生成");
  });

  it("上游非 2xx → 502 且带上游状态", async () => {
    mocks.fetchMock.mockResolvedValue(new Response("not found", { status: 404 }));
    const res = await GET(proxyReq("https://files.example.com/missing.pdf"));
    expect(res.status).toBe(502);
    expect((await res.json()).message).toContain("404");
  });

  it("源站返回 HTML 登录/错误页冒充 PDF → 502；真正的 .html 附件放行", async () => {
    mocks.fetchMock.mockResolvedValueOnce(
      new Response("<html>login</html>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }),
    );
    const htmlError = await GET(proxyReq("https://files.example.com/get-doc.pdf"));
    expect(htmlError.status).toBe(502);
    expect((await htmlError.json()).message).toContain("网页");

    mocks.fetchMock.mockResolvedValueOnce(
      new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }),
    );
    const realHtml = await GET(proxyReq("https://files.example.com/page.html"));
    expect(realHtml.status).toBe(200);
  });

  it("Content-Length 超过上限 → 413（可通过环境变量调整上限）", async () => {
    vi.stubEnv("NOTICE_PROXY_MAX_BYTES", "10");
    mocks.fetchMock.mockResolvedValue(
      new Response(new Uint8Array(11), {
        status: 200,
        headers: { "Content-Type": "application/octet-stream", "Content-Length": "11" },
      }),
    );
    const res = await GET(proxyReq("https://files.example.com/big.bin"));
    expect(res.status).toBe(413);
  });

  it("无 Content-Length 时按流式字节数兜底拦截超限", async () => {
    vi.stubEnv("NOTICE_PROXY_MAX_BYTES", "10");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(11));
        controller.close();
      },
    });
    mocks.fetchMock.mockResolvedValue(
      new Response(stream, { status: 200, headers: { "Content-Type": "application/octet-stream" } }),
    );
    const res = await GET(proxyReq("https://files.example.com/big.bin"));
    await expect(res.arrayBuffer()).rejects.toThrow();
  });

  it("源站长时间无数据 → 静默超时终止流，不无限挂住", async () => {
    vi.stubEnv("NOTICE_PROXY_IDLE_TIMEOUT_MS", "30");
    const silent = new ReadableStream<Uint8Array>({
      start() {
        // 永不 enqueue / close，模拟源站连上后不给字节
      },
    });
    mocks.fetchMock.mockResolvedValue(
      new Response(silent, { status: 200, headers: { "Content-Type": "application/pdf" } }),
    );
    const res = await GET(proxyReq("https://files.example.com/slow.pdf"));
    expect(res.status).toBe(200);
    await expect(res.arrayBuffer()).rejects.toThrow();
  });

  it("协议/内网地址校验仍生效", async () => {
    expect((await GET(proxyReq("file:///etc/passwd"))).status).toBe(400);
    expect((await GET(proxyReq("http://127.0.0.1/secret"))).status).toBe(400);
    expect((await GET(proxyReq("http://172.20.0.5/secret"))).status).toBe(400);
    expect(mocks.fetchMock).not.toHaveBeenCalled();
  });
});

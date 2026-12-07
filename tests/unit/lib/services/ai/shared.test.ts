/**
 * AI 管线共享层测试
 * @module tests/unit/lib/services/ai/shared.test.ts
 * @description notice-context（公告上下文合并）与 llm-credentials（BYOK 配置解析）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { findActiveByUser } = vi.hoisted(() => ({ findActiveByUser: vi.fn() }));

vi.mock("@/lib/repos/llm-config.repo", () => ({
  LlmConfigRepo: function (this: any) {
    Object.assign(this, { findActiveByUser });
  },
}));

vi.mock("@/lib/services/notice-public/requirements", () => ({
  loadNoticeRequirements: vi.fn(),
}));

vi.mock("@/lib/services/ai-summary/crypto", () => ({ decryptApiKey: vi.fn(() => "plain-key") }));

import { fetchNoticeContext } from "@/lib/services/ai/shared/notice-context";
import { resolveLlmCredentials } from "@/lib/services/ai/shared/llm-credentials";
import { supplierProfileFingerprint } from "@/lib/services/ai/shared/supplier-profile";
import { loadNoticeRequirements } from "@/lib/services/notice-public/requirements";
import { decryptApiKey } from "@/lib/services/ai-summary/crypto";

const loadReqsMock = vi.mocked(loadNoticeRequirements);
const decryptMock = vi.mocked(decryptApiKey);

beforeEach(() => {
  vi.clearAllMocks();
  findActiveByUser.mockResolvedValue({ base_url: "https://x", api_key: "enc", model: "m" });
  loadReqsMock.mockResolvedValue([]);
});

describe("fetchNoticeContext", () => {
  it("公告存在 → 合并结构化资格要求", async () => {
    const pool = {
      query: vi.fn()
        .mockResolvedValueOnce([[{ id: 1, title: "T", notice_type: "RFQ", country: "CN", deadline: 0, estimated_value: 0 }]]),
    } as any;
    loadReqsMock.mockResolvedValue([
      { seq: 1, type: "certification", importance: "mandatory", title: "具备 ISO9001", confidence: 0.9 },
    ]);
    const ctx = await fetchNoticeContext(pool, 1);
    expect(ctx?.requirements_text).toBe("具备 ISO9001");
    expect(ctx?.title).toBe("T");
  });

  it("公告不存在 → null", async () => {
    const pool = { query: vi.fn().mockResolvedValue([[]]) } as any;
    await expect(fetchNoticeContext(pool, 1)).resolves.toBeNull();
  });

  it("未抽取 → 资格要求为空串", async () => {
    const pool = {
      query: vi.fn().mockResolvedValueOnce([[{ id: 1, title: "T" }]]),
    } as any;
    const ctx = await fetchNoticeContext(pool, 1);
    expect(ctx?.requirements_text).toBe("");
  });
});

describe("resolveLlmCredentials", () => {
  it("配置存在且解密成功 → 返回凭据（自定义端点落全默认档位）", async () => {
    const creds = await resolveLlmCredentials({} as any, 1);
    expect(creds).toEqual({
      baseUrl: "https://x", apiKey: "plain-key", model: "m",
      summaryTimeoutMs: 60_000, scoreTimeoutMs: 30_000, supportsTemperature: true,
    });
  });

  it("命中预置档位（v4-pro）→ 凭据挂载长档评分超时", async () => {
    findActiveByUser.mockResolvedValue({
      base_url: "https://api.deepseek.com", api_key: "enc", model: "deepseek-v4-pro",
    });
    const creds = await resolveLlmCredentials({} as any, 1);
    expect(creds.scoreTimeoutMs).toBe(90_000);
    expect(creds.supportsTemperature).toBe(true);
  });

  it("命中预置档位（gpt-6-astra）→ 标记不支持 temperature", async () => {
    findActiveByUser.mockResolvedValue({
      base_url: "https://api.openai.com/v1", api_key: "enc", model: "gpt-6-astra",
    });
    const creds = await resolveLlmCredentials({} as any, 1);
    expect(creds.supportsTemperature).toBe(false);
  });

  it("配置缺失 → 41301 errLlmNotConfigured", async () => {
    findActiveByUser.mockResolvedValue(null);
    await expect(resolveLlmCredentials({} as any, 1)).rejects.toMatchObject({ status: 400, code: 41301 }); // EC_AI_NOT_CONFIGURED
  });

  it("解密失败 → 41301 errLlmNotConfigured", async () => {
    decryptMock.mockImplementationOnce(() => { throw new Error("bad key"); });
    await expect(resolveLlmCredentials({} as any, 1)).rejects.toMatchObject({ status: 400, code: 41301 }); // EC_AI_NOT_CONFIGURED
  });
});

describe("supplierProfileFingerprint（AI 摘要缓存失效依据）", () => {
  const baseProfile = { company: "甲公司", ungm_status: "已注册", tender_experience: "3-5 次" } as never;

  it("同一份画像（键顺序不同）指纹一致", () => {
    const reordered = { tender_experience: "3-5 次", company: "甲公司", ungm_status: "已注册" } as never;
    expect(supplierProfileFingerprint(baseProfile)).toBe(supplierProfileFingerprint(reordered));
  });

  it("任一诊断/画像字段变化 → 指纹变化", () => {
    const changed = { company: "甲公司", ungm_status: "未注册", tender_experience: "3-5 次" } as never;
    expect(supplierProfileFingerprint(baseProfile)).not.toBe(supplierProfileFingerprint(changed));
  });

  it("未绑定供应商 → 固定哈希，且不同于任意画像", () => {
    expect(supplierProfileFingerprint(null)).toBe(supplierProfileFingerprint(null));
    expect(supplierProfileFingerprint(null)).not.toBe(supplierProfileFingerprint(baseProfile));
  });
});

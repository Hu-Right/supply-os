import { describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { classifyProductCode, PRODUCT_KIND } from "@/shared/constants/product-kind";
import { createGuideOrder } from "@/lib/payment/orders/guide-order";
import { translateProductRequest } from "@/lib/payment/orders/create-order";

function stubPool(guideRow: Record<string, unknown> | null) {
  const calls: Array<{ sql: string; args?: unknown[] }> = [];
  const pool = {
    query: vi.fn(async () => [guideRow ? [guideRow] : [], []]),
    execute: vi.fn(async (sql: string, args?: unknown[]) => {
      calls.push({ sql, args });
      return [{ affectedRows: 1 }, []];
    }),
  } as unknown as Pool;
  return { pool, calls };
}

const strategy = { createPaymentUrl: vi.fn(async () => ({ pay_url: "https://pay/x", qr_code_url: "qr" })) };

describe("指南订单（单篇买断）", () => {
  it("guide_<id> 被识别为指南，不会掉进会员分支", () => {
    expect(classifyProductCode("guide_42")).toBe(PRODUCT_KIND.GUIDE);
  });

  it("下单体把 guide 归一成 guide_<id>（否则会掉进会员分支报 40407）", () => {
    const t = translateProductRequest({ product_kind: "guide", product_code: "6", provider: "alipay" });
    expect(t.ok).toBe(true);
    if (t.ok) expect(t.body.plan_code).toBe("guide_6");
  });

  it("0 元指南直接置 paid，不调支付渠道", async () => {
    const { pool, calls } = stubPool({ id: 7, name: "UNGM", guide_title: "UNGM 指南", guide_file: "guide_7_1.pdf", price_cents: 0, currency: "CNY", status: 1 });
    const res = await createGuideOrder({ pool, getStrategy: () => strategy as never, userId: 1, guideId: 7, provider: "mock" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.status).toBe("paid");
      expect(res.result.amount).toBe(0);
    }
    expect(strategy.createPaymentUrl).not.toHaveBeenCalled();
    expect(calls[0].sql).toContain("'paid'");
    expect(calls[0].args).toContain("7"); // product_code = 指南 id
  });

  it("未上架 / 文件缺失时拒绝下单", async () => {
    const draft = stubPool({ id: 8, name: "X", guide_title: null, guide_file: null, price_cents: 3900, currency: "CNY", status: 0 });
    await expect(createGuideOrder({ pool: draft.pool, getStrategy: () => strategy as never, userId: 1, guideId: 8, provider: "mock" })).resolves.toMatchObject({ ok: false, message: "指南未上架" });

    const noFile = stubPool({ id: 9, name: "Y", guide_title: null, guide_file: null, price_cents: 3900, currency: "CNY", status: 1 });
    await expect(createGuideOrder({ pool: noFile.pool, getStrategy: () => strategy as never, userId: 1, guideId: 9, provider: "mock" })).resolves.toMatchObject({ ok: false, message: "指南文件缺失，暂不可售" });
  });

  it("付费指南：金额与商品名快照进订单（改价不影响历史单）", async () => {
    const { pool, calls } = stubPool({ id: 11, name: "TED", guide_title: "TED 指南", guide_file: "guide_11_1.pdf", price_cents: 3900, currency: "CNY", status: 1 });
    const res = await createGuideOrder({ pool, getStrategy: () => strategy as never, userId: 1, guideId: 11, provider: "mock" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.result.amount).toBe(39);
      expect(res.result.status).toBe("pending");
      expect(res.result.payUrl).toBe("https://pay/x");
    }
    expect(calls[0].args).toContain(39);
    expect(calls[0].args).toContain("TED 指南");
    expect(calls[0].args?.some((a) => String(a).includes('"price_cents":3900'))).toBe(true);
  });
});

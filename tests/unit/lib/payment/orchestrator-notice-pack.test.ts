import { describe, it, expect, vi } from "vitest";
import { PaymentOrchestrator } from "@/lib/payment/orchestrator";

vi.mock("server-only", () => ({}));

describe("PaymentOrchestrator — 单篇资料包支付回调", () => {
  it("NP 前缀路由到 NoticePackService，不落入会员履约", async () => {
    const noticePack = {
      fulfillPaidNotification: vi.fn(async () => ({ success: true, order_no: "NP1" })),
    };
    const orchestrator = new PaymentOrchestrator(
      { setStrategyResolver() {} } as never,
      { findByOrderNo: async () => null } as never,
      {} as never,
      { setStrategyResolver() {} } as never,
      {} as never,
      { listOrders: async () => [], countOrders: async () => 0 } as never,
      {} as never,
      noticePack as never,
    );
    orchestrator.registerStrategy("alipay", {
      name: "alipay",
      createPaymentUrl: async () => ({ pay_url: "https://pay.example" }),
      verifyCallback: async () => ({
        verified: true, order_no: "NP1", provider_trade_no: "T1", amount: 500,
      }),
      queryOrderStatus: async () => ({ status: "paid" }),
    } as never);

    const result = await orchestrator.handleNotify("alipay", {}, "signature");
    expect(result).toEqual({ success: true, order_no: "NP1" });
    expect(noticePack.fulfillPaidNotification).toHaveBeenCalledWith("NP1", "T1", 500);
  });
});

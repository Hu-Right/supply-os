/**
 * POST /api/notices/:id/pack/orders — 创建单篇公告资料包订单（¥500，人工交付）
 *
 * @description 只创建待支付订单（NP 前缀，统一 orders 表），支付回调后再进入
 *              客服分配与人工交付。价格由服务端固定，不接受客户端金额。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { checkRateLimit } from "@/lib/middleware/rateLimiter";
import {
  EC_INVALID_PARAMS,
  EC_NOT_FOUND,
  EC_PAYMENT_PROVIDER_UNAVAILABLE,
  EC_PAYMENT_ORDER_NOT_FOUND,
  EC_INTERNAL_ERROR,
  EC_PHONE_NOT_BOUND,
} from "@/shared/constants/api";

const ERROR_MAP: Record<string, { status: number; code: number; message: string }> = {
  NOTICE_PACK_NOTICE_NOT_FOUND: { status: 404, code: EC_NOT_FOUND, message: "公告不存在" },
  NOTICE_PACK_ALREADY_PURCHASED: { status: 409, code: EC_INVALID_PARAMS, message: "该公告资料包已购买，请在订单中查看进度" },
  NOTICE_PACK_PHONE_REQUIRED: { status: 400, code: EC_PHONE_NOT_BOUND, message: "请先在账号设置绑定并验证手机号后再购买" },
  NOTICE_PACK_PROVIDER_UNAVAILABLE: { status: 400, code: EC_PAYMENT_PROVIDER_UNAVAILABLE, message: "支付渠道暂不可用，请更换支付方式" },
  NOTICE_PACK_PAYMENT_UNAVAILABLE: { status: 503, code: EC_PAYMENT_PROVIDER_UNAVAILABLE, message: "支付渠道暂不可用，请稍后重试" },
};

export const POST = withRoute<{ params: Promise<{ id: string }> }>(
  async (req, { params }) => {
    const auth = await requireUserKeyOrThrow(req);
    const limited = checkRateLimit(req, { windowMs: 60_000, maxAttempts: 10 }, () => `notice_pack_order:${auth.userId}`);
    if (limited) return limited;

    const { id } = await params;
    const noticeId = Number(id);
    if (!Number.isSafeInteger(noticeId) || noticeId <= 0) {
      routeError(400, EC_INVALID_PARAMS, "无效的公告 ID");
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
    }
    const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
      || req.headers.get("x-real-ip")
      || "";
    try {
      const order = await getContext().payment.noticePackService.createOrder({
        userId: auth.userId,
        noticeId,
        provider: String(body.provider || ""),
        clientIp,
      });
      return NextResponse.json(order, { status: 201 });
    } catch (err) {
      const raw = String((err as Error)?.message || "");
      const hit = Object.entries(ERROR_MAP).find(([token]) => raw.includes(token))?.[1];
      if (hit) routeError(hit.status, hit.code, hit.message);
      console.error("[notice-pack] 创建订单失败:", raw, (err as Error)?.stack);
      if (raw === "NOTICE_PACK_NOTICE_NOT_FOUND") routeError(404, EC_NOT_FOUND, "公告不存在");
      if (raw.includes("ORDER_NO_NOT_FOUND") || raw.includes("ORDER_NOT_FOUND")) {
        routeError(404, EC_PAYMENT_ORDER_NOT_FOUND, "订单不存在");
      }
      routeError(500, EC_INTERNAL_ERROR, "下单失败，请稍后重试或联系客服");
    }
  },
);

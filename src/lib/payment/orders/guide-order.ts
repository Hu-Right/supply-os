/**
 * 投标指南下单（单篇买断）
 *
 * @module lib/payment/orders/guide-order
 * @description 指南复用统一订单链路：订单行写 orders（product_kind='guide'，
 *              product_code=指南 id），支付回调按 GD 前缀路由，退款改 refunded 后
 *              门户下载闸口自动失效——不另建授权表。
 *
 *              与会员/服务的唯一差异是**定价来源**：service_catalog → bidding_guide。
 *              价格与商品名在下单时快照进订单行，后台改价不影响历史单。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { PaymentStrategy } from "../types";
import type { PaymentProviderName } from "../../types/payment";
import { nextOrderNo } from "../order-no";
import { PRODUCT_KIND } from "@/shared/constants/product-kind";
import { SITE_URL } from "../../services/seo/site";

export interface GuideOrderResult {
  orderNo: string;
  provider: PaymentProviderName;
  amount: number;
  currency: string;
  payUrl: string;
  qrCodeUrl?: string;
  status: "pending" | "paid";
  createdAt: string;
}

/** 下单窗口（与会员单一致：30 分钟） */
const PAY_WINDOW_MINUTES = 30;

export async function createGuideOrder(params: {
  pool: Pool;
  getStrategy: (provider: PaymentProviderName) => PaymentStrategy;
  userId: number;
  guideId: number;
  provider: PaymentProviderName;
  clientIp?: string;
  returnUrl?: string;
}): Promise<{ ok: true; result: GuideOrderResult } | { ok: false; message: string }> {
  const { pool, userId, guideId, provider } = params;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, name, guide_title, guide_file, price_cents, currency, status
       FROM bidding_guide WHERE id = ? LIMIT 1`,
    [guideId],
  );
  if (rows.length === 0) return { ok: false, message: "指南不存在" };
  const g = rows[0];
  if (Number(g.status) !== 1) return { ok: false, message: "指南未上架" };
  if (!g.guide_file) return { ok: false, message: "指南文件缺失，暂不可售" };

  const amount = Number(g.price_cents ?? 0) / 100;
  const currency = String(g.currency ?? "CNY");
  const productName = String(g.guide_title || g.name || `投标指南 #${guideId}`);
  const orderNo = nextOrderNo(PRODUCT_KIND.GUIDE);
  const now = new Date();

  // 0 元单：直接置 paid（不调渠道），订单即权益
  if (amount <= 0) {
    await pool.execute(
      `INSERT INTO orders
        (user_id, order_no, provider, product_kind, product_code, product_name, order_type,
         unit_price, quantity, amount, currency, status, paid_at, created_at)
       VALUES (?, ?, ?, 'guide', ?, ?, 'new', 0, 1, 0, ?, 'paid', NOW(), NOW())`,
      [userId, orderNo, provider, String(guideId), productName, currency],
    );
    return {
      ok: true,
      result: { orderNo, provider, amount: 0, currency, payUrl: "", status: "paid", createdAt: now.toISOString() },
    };
  }

  const returnUrl = params.returnUrl && params.returnUrl.startsWith(SITE_URL)
    ? params.returnUrl
    : `${SITE_URL}/guides`;
  const { pay_url, qr_code_url } = await params.getStrategy(provider).createPaymentUrl(
    orderNo, amount, productName, returnUrl, params.clientIp,
  );

  const expiresAt = new Date(Date.now() + PAY_WINDOW_MINUTES * 60_000);
  await pool.execute(
    `INSERT INTO orders
      (user_id, order_no, provider, product_kind, product_code, product_name, order_type,
       unit_price, quantity, amount, currency, status, pay_url, qr_code_url, items_snapshot,
       expires_at, created_at)
     VALUES (?, ?, ?, 'guide', ?, ?, 'new', ?, 1, ?, ?, 'pending', ?, ?, ?, ?, NOW())`,
    [userId, orderNo, provider, String(guideId), productName, amount, amount, currency,
     pay_url, qr_code_url ?? null, JSON.stringify({ guide_id: guideId, price_cents: Number(g.price_cents ?? 0) }), expiresAt],
  );

  return {
    ok: true,
    result: {
      orderNo, provider, amount, currency,
      payUrl: pay_url, qrCodeUrl: qr_code_url, status: "pending", createdAt: now.toISOString(),
    },
  };
}

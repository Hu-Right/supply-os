"use client";

// i18n-allow-file: 投标指南为中文运营内容（指南页面与购买按钮沿用中文口径）
/**
 * 投标指南购买按钮（单篇买断）
 *
 * @description **完全复用会员的收银台**：直接渲染 features/payment 的 PaymentModal，
 *              planCode 传 `guide_<id>` 虚拟商品码。会员那条链路（`/api/payment/orders`
 *              + plan_code + Provider 选择 + 二维码/跳转 + 查单）一行都不改，指南只是
 *              换了个商品码——服务端 classifyProductCode 会把它路由到 GUIDE 分支。
 */
import { useState } from "react";
import PaymentModal from "@/features/payment/components/PaymentModal";

interface Props {
  guideId: number;
  guideName: string;
  priceCents: number;
  currency: string;
}

export default function GuideBuyButton({ guideId, guideName, priceCents, currency }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-teal-800"
      >
        ¥ 购买 {(priceCents / 100).toFixed(2)} {currency}
      </button>

      {open ? (
        <PaymentModal
          planCode={`guide_${guideId}`}
          planName={guideName}
          amount={priceCents / 100}
          currency={currency}
          onClose={() => setOpen(false)}
          onPaymentSuccess={() => {
            setOpen(false);
            window.location.reload();
          }}
        />
      ) : null}
    </>
  );
}

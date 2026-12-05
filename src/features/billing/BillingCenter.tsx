"use client";

/**
 * 费用中心（壳）
 *
 * @module features/billing/BillingCenter
 * @description 状态与副作用在 `use-billing-center.ts`，渲染在 `BillingCenterView.tsx`；
 *              本文件只做组合。
 */
import { useBillingCenter } from "./use-billing-center";
import { BillingCenterView } from "./BillingCenterView";

export function BillingCenter() {
  const scope = useBillingCenter();
  return <BillingCenterView scope={scope} />;
}

/**
 * 费用中心的契约与展示映射
 *
 * @module features/billing/billing-model
 * @description 从 BillingCenter 拆出：视图类型、金额/日期格式化、发票与套餐文案映射、
 *              订单商品名兜底、企业查询结果形状。纯数据/纯函数。
 */
import type { OrderRecord } from "@/features/payment/api";
export type View = "overview" | "orders" | "bills" | "invoices" | "renewals";

export const fmt = (n: number) => "¥" + n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dateOnly = (v?: string | Date | null) => (v ? String(v).slice(0, 10) : "-");
export const INVOICE_STATUS_LABEL: Record<string, string> = {
  pending: "待开票",
  issuing: "开票中",
  issued: "已开具",
  void: "已作废",
  red_flushed: "已红冲",
};
export const PLAN_LABEL: Record<string, string> = {
  personal_m: "个人会员 · 月付",
  personal_q: "个人会员 · 季付",
  personal_y: "个人会员 · 年付",
  business_m: "企业基础会员 · 月付",
  business_q: "企业基础会员 · 季付",
  business_y: "企业基础会员 · 年付",
  concierge_m: "企业尊享会员 · 月付",
  concierge_q: "企业尊享会员 · 季付",
  concierge_y: "企业尊享会员 · 年付",
};

/** 历史订单的旧套餐码（orders.product_name 存的是英文码，目录里已下架，仅展示映射用） */
export const LEGACY_PLAN_LABEL: Record<string, string> = {
  free: "免费会员",
  starter: "商机体验",
  pro: "个人标准版（已下架）",
  personal_pro_1299: "个人会员 · 年",
  single_89: "单次体验",
  unlimited: "个人商机会员",
  business: "企业商机版",
  advisor: "企业咨询顾问",
  strategic: "战略客户版",
};

/** 订单商品展示名：优先用 order.productName（中文），否则按套餐码映射，最后兜底 */
export function orderProductLabel(order: OrderRecord): string {
  const productName = String(order.productName || "").trim();
  if (productName && /[\u4e00-\u9fa5]/.test(productName)) return productName;
  return PLAN_LABEL[order.planCode] ?? LEGACY_PLAN_LABEL[order.planCode]
    ?? (order.planCode ? `会员订单（${order.planCode}）` : "会员订单");
}

export interface EnterpriseResult {
  bound: boolean;
  enterprise: { company: string; creditCode: string | null } | null;
}

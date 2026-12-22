/**
 * 采购记录行 — 纯格式化函数（自 MyRecordsPanel.tsx 上收，行为逐字不变）。
 * 「禁止组件文件内定义可复用工具函数」条款落地。
 *
 * @module features/payment/components/records-panel/record-format
 */
import { formatDateTimeZh } from "@/shared/utils/format";
import { classifyProductCode, PRODUCT_KIND } from "@/shared/constants/product-kind";
import type { OrderRecord, AccessRecord } from "../../api";

export type RecordRow = OrderRecord | AccessRecord;

/**
 * 记录时间：解锁时间 → 支付时间 → 创建时间 逐级回落。
 * 两个端点（/api/payment/orders 与 /api/payment/access-records）都是 camel 契约，
 * 但属于不同响应体，字段并不共有，故逐支用 `in` 窄化后读自己那个键。
 */
export const recordTime = (row: RecordRow) =>
  formatDateTimeZh(
    ("grantedAt" in row ? row.grantedAt : undefined) ||
      ("paidAt" in row ? row.paidAt : undefined) ||
      ("createdAt" in row ? row.createdAt : undefined),
  );

/** 记录标题：公告标题优先；订单按商品类型生成可读类型名 */
export function recordTitle(row: RecordRow, t: (key: string) => string): string {
  // 公告标题优先
  if (row.notice?.title) return row.notice.title;
  // 订单类型：按商品类型生成可读标题（判定收口 shared/constants/product-kind）
  if ("orderNo" in row) {
    const planCode = row.planCode || "";
    switch (classifyProductCode(planCode)) {
      case PRODUCT_KIND.MATERIAL: return t("myRecordsLearningMaterial");
      case PRODUCT_KIND.BUNDLE: return t("myRecordsLearningBundle");
      case PRODUCT_KIND.COURSE: return t("myRecordsTraining");
      case PRODUCT_KIND.SERVICE: return t("myRecordsServiceOrder");
      case PRODUCT_KIND.NOTICE_PACK: return t("myRecordsNoticePack");
      default: return t("myRecordsMembershipOrder");
    }
  }
  if (row.noticeId) return String(row.noticeId);
  return t("myRecordsUntitled");
}

/** 订单副标题：金额 + 时间（不展示订单号） */
export function recordSubtitle(row: RecordRow, t: (key: string) => string): string {
  void t; // 保持与旧内联闭包相同的调用面（当前无文案分支）
  if ("orderNo" in row) {
    const amt = `${row.currency || "CNY"} ${Number(row.amount || 0).toFixed(2)}`;
    return `${amt} · ${recordTime(row)}`;
  }
  return `${row.grantType || "access"} · ${recordTime(row)}`;
}

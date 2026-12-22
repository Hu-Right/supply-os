/**
 * 单篇公告资料包 API 客户端（用户购买 / 我的资料包 / 运营工单）
 */
import { api } from "@/core/http";
import type { NoticePackDocType, NoticePackOrderStatus } from "@/shared/constants/notice-pack";

export interface NoticePackDeliverable {
  docType: NoticePackDocType;
  sortNo: number;
  status: "pending" | "delivered";
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  deliveredAt: string | null;
}

export interface NoticePackOrder {
  orderNo: string;
  noticeId: number;
  noticeTitle: string;
  buyerName: string | null;
  countryCode: string | null;
  deadlineAt: number | null;
  sourceUrl: string | null;
  amount: number;
  currency: string;
  status: NoticePackOrderStatus;
  assignedTo: string | null;
  assignedAt: string | null;
  paidAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  deliverables: NoticePackDeliverable[];
}

export interface NoticePackOpsOrder extends NoticePackOrder {
  contactPhone: string | null;
  contactWechat: string | null;
  contactEmail: string | null;
  assignedBy: string | null;
}

export interface NoticePackPaymentOrder {
  orderNo: string;
  provider: "alipay" | "wechat" | "mock";
  status: "pending" | "paid";
  amount: number;
  currency: string;
  createdAt: string;
  payUrl: string | null;
  qrCodeUrl: string | null;
}

export async function fetchNoticePackOrder(noticeId: number): Promise<{ order: NoticePackOrder | null }> {
  return api<{ order: NoticePackOrder | null }>(`/api/notices/${noticeId}/pack`, { cache: "no-store" });
}

export async function createNoticePackOrder(
  noticeId: number,
  input: { provider: "alipay" | "wechat" },
): Promise<NoticePackPaymentOrder> {
  return api<NoticePackPaymentOrder>(`/api/notices/${noticeId}/pack/orders`, {
    method: "POST",
    body: input,
  });
}

export async function fetchMyNoticePackOrders(): Promise<{ list: NoticePackOrder[] }> {
  return api<{ list: NoticePackOrder[] }>("/api/notice-pack-orders", { cache: "no-store" });
}

export async function fetchOpsNoticePackOrders(): Promise<{
  orders: NoticePackOpsOrder[];
  staff: { userId: number; email: string; label: string };
}> {
  return api<{ orders: NoticePackOpsOrder[]; staff: { userId: number; email: string; label: string } }>(
    "/api/ops/notice-packs",
    { cache: "no-store" },
  );
}

export async function assignOpsNoticePackOrder(
  orderNo: string,
  assignee: string,
): Promise<{ order: NoticePackOpsOrder }> {
  return api<{ order: NoticePackOpsOrder }>(`/api/ops/notice-packs/${encodeURIComponent(orderNo)}`, {
    method: "PATCH",
    body: { assignee },
  });
}

export async function uploadOpsNoticePackDeliverable(
  orderNo: string,
  docType: NoticePackDocType,
  file: File,
): Promise<{ deliverable: NoticePackDeliverable; order: NoticePackOpsOrder }> {
  const form = new FormData();
  form.append("file", file);
  return api<{ deliverable: NoticePackDeliverable; order: NoticePackOpsOrder }>(
    `/api/ops/notice-packs/${encodeURIComponent(orderNo)}/deliverables/${docType}`,
    { method: "POST", body: form },
  );
}

export function noticePackDeliverableUrl(orderNo: string, docType: NoticePackDocType): string {
  return `/api/notice-pack-orders/${encodeURIComponent(orderNo)}/deliverables/${docType}`;
}

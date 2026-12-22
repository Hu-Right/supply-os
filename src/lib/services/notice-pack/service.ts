/**
 * 单篇公告资料包 · 下单 / 支付履约 / 人工交付
 *
 * @module lib/services/notice-pack/service
 * @description 2026-12-21 业务口径：
 *              - ¥500 购买单条公告的 4 份人工定制资料，不要求提前做好文档；
 *              - 支付成功后进入「待分配客服」，客服按实际情况制作并上传 4 个文件；
 *              - 支付仍走统一 orders 表（NP 前缀 + product_kind=notice_pack），
 *                本服务负责 notice_pack_orders / deliverables 两张履约表。
 */
import "server-only";
import path from "node:path";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { PaymentStrategy } from "@/lib/payment/types";
import type { PaymentProviderName } from "@/types/payment";
import { nextOrderNo } from "@/lib/payment/order-no";
import { toQrDataUrl } from "@/lib/payment/qr";
import { SITE_URL } from "@/lib/services/seo/site";
import { PRODUCT_KIND } from "@/shared/constants/product-kind";
import {
  NOTICE_PACK_ACTIVE_STATUSES,
  NOTICE_PACK_CURRENCY,
  NOTICE_PACK_DOCS as DOCS,
  NOTICE_PACK_PRICE,
  NOTICE_PACK_STATUS,
  NOTICE_PACK_WORKABLE_STATUSES,
  isNoticePackDocType,
  type NoticePackDocType,
  type NoticePackOrderStatus,
} from "@/shared/constants/notice-pack";

export interface NoticePackDeliverableView {
  docType: NoticePackDocType;
  sortNo: number;
  status: "pending" | "delivered";
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  deliveredAt: string | null;
}

/** 用户侧订单视图（不含联系方式；联系方式只给运营页） */
export interface NoticePackUserOrderView {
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
  deliverables: NoticePackDeliverableView[];
}

/** 运营侧订单视图（含用户联系方式） */
export interface NoticePackOpsOrderView extends NoticePackUserOrderView {
  contactPhone: string | null;
  contactWechat: string | null;
  contactEmail: string | null;
  assignedBy: string | null;
}

interface PackRow extends RowDataPacket {
  order_no: string;
  user_id: number;
  notice_id: number;
  notice_title: string;
  buyer_name: string | null;
  country_code: string | null;
  deadline_at: number | null;
  source_url: string | null;
  contact_phone: string | null;
  contact_wechat: string | null;
  contact_email: string | null;
  amount: string | number;
  currency: string;
  status: NoticePackOrderStatus;
  assigned_to: string | null;
  assigned_by: string | null;
  assigned_at: Date | string | null;
  paid_at: Date | string | null;
  delivered_at: Date | string | null;
  created_at: Date | string;
}

interface DeliverableRow extends RowDataPacket {
  order_no: string;
  doc_type: string;
  sort_no: number;
  status: "pending" | "delivered";
  file_name: string | null;
  original_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  delivered_at: Date | string | null;
}

export interface NoticePackPaymentOrder {
  orderNo: string;
  provider: PaymentProviderName;
  status: "pending" | "paid";
  amount: number;
  currency: string;
  createdAt: string;
  payUrl: string | null;
  qrCodeUrl: string | null;
}

export interface NoticePackNotifyResult {
  success: boolean;
  order_no: string;
  message?: string;
}

const PAID_PACK_STATUSES = NOTICE_PACK_ACTIVE_STATUSES as string[];
const WORKABLE_STATUSES = NOTICE_PACK_WORKABLE_STATUSES as string[];

const UPLOAD_EXTENSIONS = new Set([".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".zip"]);
export const NOTICE_PACK_MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const SAFE_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
};

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function cleanContact(value: unknown, maxLength: number): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return text.slice(0, maxLength);
}

function mapDeliverable(row: DeliverableRow): NoticePackDeliverableView {
  return {
    docType: row.doc_type as NoticePackDocType,
    sortNo: Number(row.sort_no),
    status: row.status === "delivered" ? "delivered" : "pending",
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes),
    deliveredAt: iso(row.delivered_at),
  };
}

/**
 * 订单是否占用了「已购买」资格。pending_payment / refunded 不算已购。
 */
export function isPurchasedNoticePackStatus(status: unknown): boolean {
  return typeof status === "string" && PAID_PACK_STATUSES.includes(status);
}

export class NoticePackService {
  private getStrategyFn: ((provider: PaymentProviderName) => PaymentStrategy) | null = null;

  constructor(
    private pool: Pool,
    private paymentMode: "live" | "mock",
  ) {}

  setStrategyResolver(opts: { getStrategy: (provider: PaymentProviderName) => PaymentStrategy }): void {
    this.getStrategyFn = opts.getStrategy;
  }

  private strategy(provider: PaymentProviderName): PaymentStrategy {
    if (!this.getStrategyFn) throw new Error("NOTICE_PACK_PAYMENT_UNAVAILABLE");
    try {
      return this.getStrategyFn(provider);
    } catch {
      throw new Error("NOTICE_PACK_PROVIDER_UNAVAILABLE");
    }
  }

  /** 创建待支付订单：订单落统一 orders，履约快照落 notice_pack_orders + 4 个交付槽 */
  async createOrder(params: {
    userId: number;
    noticeId: number;
    provider: string;
    clientIp?: string;
  }): Promise<NoticePackPaymentOrder> {
    // 联系方式取订单账号本身的注册信息，不再让用户重复填写。
    const [userRows] = await this.pool.query<RowDataPacket[]>(
      "SELECT email, phone, phone_verified FROM users WHERE id = ? LIMIT 1",
      [params.userId],
    );
    const user = userRows[0] as {
      email: string | null; phone: string | null; phone_verified: number | string | null;
    } | undefined;
    const contactPhone = cleanContact(user?.phone, 64);
    const contactEmail = cleanContact(user?.email, 190)?.toLowerCase() ?? null;
    // 1 小时内客服电话联系的前提是账号有一个已验证手机号；不在订单里重复收手机号。
    if (!contactPhone || Number(user?.phone_verified) !== 1) {
      throw new Error("NOTICE_PACK_PHONE_REQUIRED");
    }

    const [noticeRows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, title_orig, title_zh, buyer_name_raw, buyer_name_zh,
              country_code, deadline_at, source_url
         FROM notice WHERE id = ? LIMIT 1`,
      [params.noticeId],
    );
    const notice = noticeRows[0] as Record<string, unknown> | undefined;
    if (!notice) throw new Error("NOTICE_PACK_NOTICE_NOT_FOUND");

    const [existing] = await this.pool.query<RowDataPacket[]>(
      `SELECT 1 FROM notice_pack_orders
        WHERE user_id = ? AND notice_id = ? AND status IN (${PAID_PACK_STATUSES.map(() => "?").join(",")})
        LIMIT 1`,
      [params.userId, params.noticeId, ...PAID_PACK_STATUSES],
    );
    if (existing.length > 0) throw new Error("NOTICE_PACK_ALREADY_PURCHASED");

    if (this.paymentMode === "live" && params.provider !== "alipay" && params.provider !== "wechat") {
      throw new Error("NOTICE_PACK_PROVIDER_UNAVAILABLE");
    }
    const provider = (this.paymentMode === "live" ? params.provider : "mock") as PaymentProviderName;
    if (this.paymentMode === "live" && provider !== "alipay" && provider !== "wechat") {
      throw new Error("NOTICE_PACK_PROVIDER_UNAVAILABLE");
    }
    const strategy = this.strategy(provider);

    const noticeTitle = String(notice.title_zh || notice.title_orig || "").trim() || `公告 #${params.noticeId}`;
    const productName = `单篇公告资料包｜${noticeTitle}`.slice(0, 250);
    const orderNo = nextOrderNo(PRODUCT_KIND.NOTICE_PACK);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 60_000);
    const returnUrl = `${SITE_URL}/procurement/notice/${params.noticeId}/detail?pack_order=${encodeURIComponent(orderNo)}`;
    const { pay_url, qr_code_url } = await strategy.createPaymentUrl(
      orderNo,
      NOTICE_PACK_PRICE,
      productName,
      returnUrl,
      params.clientIp,
    );
    const clientPayUrl = provider === "alipay"
      ? `/api/payment/alipay/redirect/${encodeURIComponent(orderNo)}`
      : pay_url;
    const qrCodeDataUrl = qr_code_url ? await toQrDataUrl(qr_code_url) : null;

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute<ResultSetHeader>(
        `INSERT INTO orders
          (user_id, order_no, provider, product_kind, product_code, product_name, order_type,
           unit_price, quantity, amount, currency, status, pay_url, qr_code_url, items_snapshot,
           expires_at, created_at)
         VALUES (?, ?, ?, 'notice_pack', ?, ?, 'new', ?, 1, ?, ?, 'pending', ?, ?, ?, ?, NOW())`,
        [
          params.userId, orderNo, provider, String(params.noticeId), productName,
          NOTICE_PACK_PRICE, NOTICE_PACK_PRICE, NOTICE_PACK_CURRENCY,
          pay_url, qr_code_url ?? null,
          JSON.stringify({ noticeId: params.noticeId, docTypes: DOCS.map((d) => d.code), amount: NOTICE_PACK_PRICE }),
          expiresAt,
        ],
      );
      await conn.execute<ResultSetHeader>(
        `INSERT INTO notice_pack_orders
          (order_no, user_id, notice_id, notice_title, buyer_name, country_code, deadline_at, source_url,
           contact_phone, contact_wechat, contact_email, amount, currency, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', NOW())`,
        [
          orderNo, params.userId, params.noticeId, noticeTitle,
          String(notice.buyer_name_zh || notice.buyer_name_raw || "").trim() || null,
          notice.country_code ? String(notice.country_code) : null,
          Number(notice.deadline_at) > 0 ? Number(notice.deadline_at) : null,
          notice.source_url ? String(notice.source_url).slice(0, 1000) : null,
          contactPhone, null, contactEmail,
          NOTICE_PACK_PRICE, NOTICE_PACK_CURRENCY,
        ],
      );
      for (const doc of DOCS) {
        await conn.execute<ResultSetHeader>(
          `INSERT INTO notice_pack_deliverables (order_no, doc_type, sort_no, status)
           VALUES (?, ?, ?, 'pending')`,
          [orderNo, doc.code, doc.sortNo],
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    return {
      orderNo,
      provider,
      status: "pending",
      amount: NOTICE_PACK_PRICE,
      currency: NOTICE_PACK_CURRENCY,
      createdAt: now.toISOString(),
      payUrl: clientPayUrl || null,
      qrCodeUrl: qrCodeDataUrl,
    };
  }

  /** 支付成功通知后的履约：orders 标 paid + pack 待分配。幂等、同一事务。 */
  async fulfillPaidNotification(
    orderNo: string,
    providerTradeNo: string | undefined,
    callbackAmount: number,
  ): Promise<NoticePackNotifyResult> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT status, amount FROM orders
          WHERE order_no = ? AND product_kind = 'notice_pack' FOR UPDATE`,
        [orderNo],
      );
      const order = rows[0] as { status: string; amount: string | number } | undefined;
      if (!order) {
        await conn.rollback();
        return { success: false, order_no: orderNo, message: "ORDER_NOT_FOUND" };
      }
      if (!Number.isFinite(callbackAmount) || callbackAmount <= 0
          || Math.abs(Number(order.amount) - callbackAmount) > 0.01) {
        await conn.rollback();
        return { success: false, order_no: orderNo, message: "AMOUNT_MISMATCH" };
      }
      if (order.status === "pending") {
        const [packRows] = await conn.query<RowDataPacket[]>(
          "SELECT status FROM notice_pack_orders WHERE order_no = ? FOR UPDATE",
          [orderNo],
        );
        if (packRows.length === 0) throw new Error("NOTICE_PACK_FULFILLMENT_MISSING");
        await conn.execute<ResultSetHeader>(
          `UPDATE orders SET status = 'paid', provider_trade_no = ?, paid_at = NOW()
            WHERE order_no = ? AND status = 'pending'`,
          [providerTradeNo ?? null, orderNo],
        );
        await conn.execute<ResultSetHeader>(
          `UPDATE notice_pack_orders
              SET status = 'awaiting_assignment', paid_at = COALESCE(paid_at, NOW())
            WHERE order_no = ? AND status = 'pending_payment'`,
          [orderNo],
        );
      } else if (order.status !== "paid" && order.status !== "refunded") {
        await conn.rollback();
        return { success: false, order_no: orderNo, message: "ORDER_NOT_PAYABLE" };
      } else if (order.status === "paid") {
        // 已支付重复通知：确认履约行没有停在待支付（修复历史半提交/补偿）
        await conn.execute<ResultSetHeader>(
          `UPDATE notice_pack_orders
              SET status = 'awaiting_assignment', paid_at = COALESCE(paid_at, NOW())
            WHERE order_no = ? AND status = 'pending_payment'`,
          [orderNo],
        );
      }
      await conn.commit();
      return { success: true, order_no: orderNo };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async findOrderForAuth(orderNo: string): Promise<{ user_id: number; status: string } | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT user_id, status FROM orders
        WHERE order_no = ? AND product_kind = 'notice_pack' LIMIT 1`,
      [orderNo],
    );
    const row = rows[0] as { user_id: number; status: string } | undefined;
    return row ?? null;
  }

  async queryPaymentOrder(orderNo: string): Promise<{
    orderNo: string; status: string; amount: number; currency: string; provider: string; paidAt: string | null;
  } | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT order_no, status, amount, currency, provider, paid_at
         FROM orders WHERE order_no = ? AND product_kind = 'notice_pack' LIMIT 1`,
      [orderNo],
    );
    const row = rows[0] as {
      order_no: string; status: string; amount: string | number; currency: string; provider: string; paid_at: Date | string | null;
    } | undefined;
    if (!row) return null;
    return {
      orderNo: row.order_no,
      status: row.status,
      amount: Number(row.amount),
      currency: row.currency,
      provider: row.provider,
      paidAt: iso(row.paid_at),
    };
  }

  async fulfillMockOrder(orderNo: string): Promise<{ found: boolean; paid: boolean }> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT provider, amount FROM orders
        WHERE order_no = ? AND product_kind = 'notice_pack' LIMIT 1`,
      [orderNo],
    );
    const row = rows[0] as { provider: string; amount: string | number } | undefined;
    if (!row) return { found: false, paid: false };
    if (row.provider !== "mock") return { found: true, paid: false };
    const res = await this.fulfillPaidNotification(orderNo, undefined, Number(row.amount));
    return { found: true, paid: res.success };
  }

  async refundOrder(orderNo: string): Promise<{ found: boolean; reversed: boolean }> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT status FROM orders WHERE order_no = ? AND product_kind = 'notice_pack' FOR UPDATE`,
        [orderNo],
      );
      if (rows.length === 0) {
        await conn.rollback();
        return { found: false, reversed: false };
      }
      const status = String(rows[0].status);
      if (status !== "paid") {
        await conn.rollback();
        return { found: true, reversed: false };
      }
      await conn.execute<ResultSetHeader>(
        `UPDATE orders SET status = 'refunded', refunded_at = NOW(), refund_amount = amount
          WHERE order_no = ? AND status = 'paid'`,
        [orderNo],
      );
      await conn.execute<ResultSetHeader>(
        `UPDATE notice_pack_orders SET status = 'refunded' WHERE order_no = ?`,
        [orderNo],
      );
      await conn.commit();
      return { found: true, reversed: true };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async assignOrder(orderNo: string, assignee: string, assignedBy: string): Promise<"ok" | "not_found" | "not_assignable"> {
    const name = assignee.trim().slice(0, 120);
    if (!name) return "not_assignable";
    const [rows] = await this.pool.query<RowDataPacket[]>(
      "SELECT status FROM notice_pack_orders WHERE order_no = ? LIMIT 1",
      [orderNo],
    );
    if (rows.length === 0) return "not_found";
    const status = String(rows[0].status);
    if (!WORKABLE_STATUSES.includes(status)) return "not_assignable";
    await this.pool.execute<ResultSetHeader>(
      `UPDATE notice_pack_orders
          SET assigned_to = ?, assigned_by = ?, assigned_at = NOW(),
              status = CASE WHEN status = 'awaiting_assignment' THEN 'assigned' ELSE status END
        WHERE order_no = ?`,
      [name, assignedBy.slice(0, 190), orderNo],
    );
    return "ok";
  }

  async saveDeliverable(params: {
    orderNo: string;
    docType: string;
    originalName: string;
    mimeType: string;
    content: Buffer;
    uploadedBy: number;
    staffLabel: string;
  }): Promise<NoticePackDeliverableView> {
    if (!isNoticePackDocType(params.docType)) throw new Error("NOTICE_PACK_INVALID_DOC_TYPE");
    const ext = path.extname(params.originalName || "").toLowerCase();
    if (!UPLOAD_EXTENSIONS.has(ext)) throw new Error("NOTICE_PACK_FILE_TYPE_INVALID");
    if (params.content.length === 0) throw new Error("NOTICE_PACK_FILE_EMPTY");
    if (params.content.length > NOTICE_PACK_MAX_UPLOAD_BYTES) throw new Error("NOTICE_PACK_FILE_TOO_LARGE");
    // 不信任浏览器声明的 MIME：按允许的扩展名固定类型，下载时更安全
    const safeMime = SAFE_MIME[ext] || "application/octet-stream";
    const originalName = (params.originalName || `资料${ext}`).slice(0, 255);
    const filename = `noticepack_${params.orderNo}_${params.docType}_${Date.now()}${ext}`.slice(0, 120);

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [orderRows] = await conn.query<RowDataPacket[]>(
        `SELECT status, assigned_to FROM notice_pack_orders WHERE order_no = ? FOR UPDATE`,
        [params.orderNo],
      );
      const order = orderRows[0] as { status: string; assigned_to: string | null } | undefined;
      if (!order) throw new Error("NOTICE_PACK_ORDER_NOT_FOUND");
      if (!WORKABLE_STATUSES.includes(order.status)) throw new Error("NOTICE_PACK_ORDER_NOT_WORKABLE");
      if (!order.assigned_to) throw new Error("NOTICE_PACK_NOT_ASSIGNED");

      const [oldRows] = await conn.query<RowDataPacket[]>(
        `SELECT file_name FROM notice_pack_deliverables
          WHERE order_no = ? AND doc_type = ? FOR UPDATE`,
        [params.orderNo, params.docType],
      );
      if (oldRows.length === 0) throw new Error("NOTICE_PACK_DELIVERABLE_NOT_FOUND");
      const oldFilename = (oldRows[0] as { file_name: string | null }).file_name;

      await conn.execute<ResultSetHeader>(
        `INSERT INTO upload_files (filename, content, content_type, size_bytes, uploaded_by)
         VALUES (?, ?, ?, ?, ?)`,
        [filename, params.content, safeMime, params.content.length, params.uploadedBy],
      );
      await conn.execute<ResultSetHeader>(
        `UPDATE notice_pack_deliverables
            SET status = 'delivered', file_name = ?, original_name = ?, mime_type = ?, size_bytes = ?,
                delivered_by = ?, delivered_at = NOW()
          WHERE order_no = ? AND doc_type = ?`,
        [filename, originalName, safeMime, params.content.length, params.staffLabel.slice(0, 190), params.orderNo, params.docType],
      );
      if (oldFilename && oldFilename !== filename) {
        await conn.execute<ResultSetHeader>("DELETE FROM upload_files WHERE filename = ?", [oldFilename]);
      }
      const [countRows] = await conn.query<RowDataPacket[]>(
        `SELECT SUM(status = 'delivered') AS deliveredCount
           FROM notice_pack_deliverables WHERE order_no = ?`,
        [params.orderNo],
      );
      const deliveredCount = Number((countRows[0] as { deliveredCount: number | string }).deliveredCount ?? 0);
      const allDelivered = deliveredCount >= DOCS.length;
      await conn.execute<ResultSetHeader>(
        `UPDATE notice_pack_orders
            SET status = ?, delivered_at = CASE WHEN ? = 1 THEN NOW() ELSE delivered_at END
          WHERE order_no = ?`,
        [allDelivered ? NOTICE_PACK_STATUS.DELIVERED : NOTICE_PACK_STATUS.IN_PROGRESS, allDelivered ? 1 : 0, params.orderNo],
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const view = await this.getDeliverableMeta(params.orderNo, params.docType);
    if (!view) throw new Error("NOTICE_PACK_DELIVERABLE_NOT_FOUND");
    return view;
  }

  async getDeliverableMeta(orderNo: string, docType: string): Promise<NoticePackDeliverableView | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT order_no, doc_type, sort_no, status, original_name, mime_type, size_bytes, delivered_at
         FROM notice_pack_deliverables WHERE order_no = ? AND doc_type = ? LIMIT 1`,
      [orderNo, docType],
    );
    const row = rows[0] as DeliverableRow | undefined;
    return row ? mapDeliverable(row) : null;
  }

  /** 用户下载：必须是购买者本人、订单已支付、文档已交付 */
  async getDownload(orderNo: string, docType: string, userId: number): Promise<{
    content: Buffer; contentType: string; filename: string;
  } | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT u.content, u.content_type, d.original_name, d.file_name
         FROM notice_pack_orders po
         JOIN orders o ON o.order_no = po.order_no
         JOIN notice_pack_deliverables d ON d.order_no = po.order_no
         JOIN upload_files u ON u.filename = d.file_name
        WHERE po.order_no = ? AND po.user_id = ? AND d.doc_type = ?
          AND d.status = 'delivered' AND o.status = 'paid'
          AND po.status IN ('assigned','in_progress','delivered')
        LIMIT 1`,
      [orderNo, userId, docType],
    );
    const row = rows[0] as {
      content: Buffer; content_type: string; original_name: string | null; file_name: string;
    } | undefined;
    if (!row) return null;
    return {
      content: row.content,
      contentType: row.content_type || "application/octet-stream",
      filename: row.original_name || row.file_name || "资料",
    };
  }

  private deliverablesForOrders(rows: DeliverableRow[]): Map<string, NoticePackDeliverableView[]> {
    const map = new Map<string, NoticePackDeliverableView[]>();
    for (const row of rows) {
      if (!isNoticePackDocType(row.doc_type)) continue;
      const list = map.get(row.order_no) ?? [];
      list.push(mapDeliverable(row));
      map.set(row.order_no, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sortNo - b.sortNo);
    return map;
  }

  private async loadDeliverables(orderNos: string[]): Promise<Map<string, NoticePackDeliverableView[]>> {
    if (orderNos.length === 0) return new Map();
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT order_no, doc_type, sort_no, status, file_name, original_name, mime_type, size_bytes, delivered_at
         FROM notice_pack_deliverables
        WHERE order_no IN (${orderNos.map(() => "?").join(",")})
        ORDER BY sort_no`,
      orderNos,
    );
    return this.deliverablesForOrders(rows as DeliverableRow[]);
  }

  private toUserView(row: PackRow, deliverables: NoticePackDeliverableView[]): NoticePackUserOrderView {
    return {
      orderNo: row.order_no,
      noticeId: Number(row.notice_id),
      noticeTitle: row.notice_title,
      buyerName: row.buyer_name,
      countryCode: row.country_code,
      deadlineAt: row.deadline_at == null ? null : Number(row.deadline_at),
      sourceUrl: row.source_url,
      amount: Number(row.amount),
      currency: row.currency,
      status: row.status,
      assignedTo: row.assigned_to,
      assignedAt: iso(row.assigned_at),
      paidAt: iso(row.paid_at),
      deliveredAt: iso(row.delivered_at),
      createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
      deliverables,
    };
  }

  private toOpsView(row: PackRow, deliverables: NoticePackDeliverableView[]): NoticePackOpsOrderView {
    return {
      ...this.toUserView(row, deliverables),
      contactPhone: row.contact_phone,
      contactWechat: row.contact_wechat,
      contactEmail: row.contact_email,
      assignedBy: row.assigned_by,
    };
  }

  async getLatestActiveForUserNotice(userId: number, noticeId: number): Promise<NoticePackUserOrderView | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT * FROM notice_pack_orders
        WHERE user_id = ? AND notice_id = ? AND status IN (${PAID_PACK_STATUSES.map(() => "?").join(",")})
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [userId, noticeId, ...PAID_PACK_STATUSES],
    );
    const row = rows[0] as PackRow | undefined;
    if (!row) return null;
    const deliverables = await this.loadDeliverables([row.order_no]);
    return this.toUserView(row, deliverables.get(row.order_no) ?? []);
  }

  async listUserOrders(userId: number): Promise<NoticePackUserOrderView[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT * FROM notice_pack_orders
        WHERE user_id = ? AND status <> 'pending_payment'
        ORDER BY created_at DESC, id DESC LIMIT 100`,
      [userId],
    );
    const packRows = rows as PackRow[];
    const deliverables = await this.loadDeliverables(packRows.map((r) => r.order_no));
    return packRows.map((row) => this.toUserView(row, deliverables.get(row.order_no) ?? []));
  }

  async listOpsOrders(): Promise<NoticePackOpsOrderView[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT * FROM notice_pack_orders
        WHERE status <> 'pending_payment'
        ORDER BY FIELD(status, 'awaiting_assignment', 'assigned', 'in_progress', 'delivered', 'refunded'),
                 COALESCE(paid_at, created_at) DESC, id DESC
        LIMIT 200`,
    );
    const packRows = rows as PackRow[];
    const deliverables = await this.loadDeliverables(packRows.map((r) => r.order_no));
    return packRows.map((row) => this.toOpsView(row, deliverables.get(row.order_no) ?? []));
  }

  async getOpsOrder(orderNo: string): Promise<NoticePackOpsOrderView | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      "SELECT * FROM notice_pack_orders WHERE order_no = ? LIMIT 1",
      [orderNo],
    );
    const row = rows[0] as PackRow | undefined;
    if (!row) return null;
    const deliverables = await this.loadDeliverables([row.order_no]);
    return this.toOpsView(row, deliverables.get(row.order_no) ?? []);
  }
}

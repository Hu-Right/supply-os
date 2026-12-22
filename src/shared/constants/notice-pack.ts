/**
 * 单篇公告资料包（¥500，人工客服交付）共享常量
 *
 * @module shared/constants/notice-pack
 * @description 服务端下单/支付/交付与前端展示共用同一份价格、四个文档和状态口径。
 */
export const NOTICE_PACK_PRICE = 500;
export const NOTICE_PACK_CURRENCY = "CNY";

export const NOTICE_PACK_DOCS = [
  { code: "procurement_detail", sortNo: 1, i18nKey: "noticePackDocProcurement" },
  { code: "website_guide", sortNo: 2, i18nKey: "noticePackDocWebsite" },
  { code: "competitor_research", sortNo: 3, i18nKey: "noticePackDocCompetitor" },
  { code: "buyer_analysis", sortNo: 4, i18nKey: "noticePackDocBuyer" },
] as const;

export type NoticePackDocType = (typeof NOTICE_PACK_DOCS)[number]["code"];

export const NOTICE_PACK_DOC_CODES = NOTICE_PACK_DOCS.map((doc) => doc.code) as NoticePackDocType[];

export const NOTICE_PACK_STATUS = {
  PENDING_PAYMENT: "pending_payment",
  AWAITING_ASSIGNMENT: "awaiting_assignment",
  ASSIGNED: "assigned",
  IN_PROGRESS: "in_progress",
  DELIVERED: "delivered",
  REFUNDED: "refunded",
  CANCELLED: "cancelled",
} as const;

export type NoticePackOrderStatus = (typeof NOTICE_PACK_STATUS)[keyof typeof NOTICE_PACK_STATUS];

/** 已付款、仍在履约流程中的状态（决定是否展示已购卡片、是否允许再次购买） */
export const NOTICE_PACK_ACTIVE_STATUSES: NoticePackOrderStatus[] = [
  NOTICE_PACK_STATUS.AWAITING_ASSIGNMENT,
  NOTICE_PACK_STATUS.ASSIGNED,
  NOTICE_PACK_STATUS.IN_PROGRESS,
  NOTICE_PACK_STATUS.DELIVERED,
];

/** 运营人员可分配/上传文档的状态 */
export const NOTICE_PACK_WORKABLE_STATUSES: NoticePackOrderStatus[] = [
  NOTICE_PACK_STATUS.AWAITING_ASSIGNMENT,
  NOTICE_PACK_STATUS.ASSIGNED,
  NOTICE_PACK_STATUS.IN_PROGRESS,
];

export function isNoticePackDocType(value: unknown): value is NoticePackDocType {
  return typeof value === "string" && (NOTICE_PACK_DOCS as readonly { code: string }[]).some((d) => d.code === value);
}

export function isNoticePackActiveStatus(value: unknown): value is NoticePackOrderStatus {
  return typeof value === "string" && (NOTICE_PACK_ACTIVE_STATUSES as string[]).includes(value);
}

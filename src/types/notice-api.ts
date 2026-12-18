/**
 * 新主表 notice 的接口 DTO
 *
 * @module types/notice-api
 * @description 接口只返回 notice 字段；旧 notice_public 的列名/空列不再出现在响应里。
 *              页面组件需要的旧展示字段由客户端适配层转换，不进入接口契约。
 */
export interface NoticeCardDto {
  id: number;
  sourceNoticeId: string;
  buyerReference: string | null;
  titleOrig: string;
  titleZh: string | null;
  /** 跨平台去重主从指针:从行指向主行 id(主行为 null);搜索组装层据此折叠 */
  mergedIntoNoticeId?: number | null;
  procurementType: number;
  countryCode: string | null;
  buyerNameRaw: string | null;
  buyerNameZh: string | null;
  /** mysql2 DECIMAL 返回字符串 */
  amountValue: string | null;
  amountCurrency: string | null;
  deadlineAt: number | null;
  deadlinePrecision: number;
  deadlineState: number;
  deadlineType: number;
  deadlineTimezone: string | null;
  timezoneSource: number;
  publishedAt: number | null;
  isOpportunity: boolean;
  platformName: string | null;
  attachments: Array<{ name?: string; url?: string; type?: string }>;
  contacts: unknown;
}

export interface NoticeListDto {
  items: NoticeCardDto[];
  total: number;
  page: number;
  page_size: number;
  fallback?: string;
  matchRelaxed?: boolean;
  variant?: string;
  advancedDegraded?: boolean;
  needsIndustrySelection?: boolean;
}

export interface NoticeDocDto {
  seq: number;
  name: string | null;
  url: string | null;
  mime: string | null;
  sizeBytes: number | null;
  textStatus: number;
}

export interface NoticeItemDto {
  seq: number;
  nameZh: string;
  nameEn: string | null;
  quantity: string | null;
  unit: string | null;
  specs: unknown;
  ugtCode: string | null;
  rawText: string | null;
}

export interface NoticeRequirementDto {
  seq: number;
  type: number;
  importance: number;
  isGate: number;
  title: string;
  rawText: string | null;
  confidence: number | null;
}

export interface NoticeTimePointDto {
  kind: number;
  at: number;
  timezone: string | null;
  precision: number;
  label: string | null;
}

export interface NoticeDetailDto {
  id: number;
  sourceNoticeId: string;
  buyerReference: string | null;
  sourceUrl: string;
  titleOrig: string;
  titleZh: string | null;
  contentOrig: string | null;
  contentZh: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  countryCode: string | null;
  countryCodes: unknown;
  buyerId: number | null;
  buyerNameRaw: string | null;
  buyerNameZh: string | null;
  platformName: string | null;
  platform?: { canonical: string; code: string | null; zh: string } | null;
  procurementType: number;
  noticeKind: number;
  lifecycle: number;
  publishedAt: number | null;
  deadlineAt: number | null;
  deadlinePrecision: number;
  deadlineState: number;
  deadlineType: number;
  deadlineTimezone: string | null;
  timezoneSource: number;
  amountValue: string | null;
  amountCurrency: string | null;
  amountState: number;
  amountRaw: string | null;
  incoterm: string | null;
  paymentTerms: string | null;
  deliveryDaysRequired: number | null;
  contractDurationDays: number | null;
  contacts: unknown;
  registrationLevel: number;
  beneficiaryCountries: string | null;
  industryCode: string | null;
  isOpportunity: boolean;
  docs: NoticeDocDto[];
  items: NoticeItemDto[];
  requirements: NoticeRequirementDto[];
  timePoints: NoticeTimePointDto[];
  coreLocked: boolean;
  qualificationAccess?: boolean;
  fileAccess?: boolean;
  /** 跨平台去重:本行的其他平台版本(仅主行携带;从行访问时已解析为主行) */
  alsoOn?: Array<{ noticeId: number; platformName: string | null; sourceUrl: string | null }>;
  /** 从行访问时的原始请求 id(响应体为主行数据) */
  mergedFromNoticeId?: number | null;
}

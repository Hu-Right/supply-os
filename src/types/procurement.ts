/**
 * 采购公告类型 —— 对外契约（camelCase）
 *
 * 字段名不再镜像 notice_public 列名：列名属存储层，契约由本文件定义，
 * 行→视图的改名集中在 lib/services/notice-public/view.ts 一处（命名红线②）。
 * 因此本文件里的名字就是响应 JSON 的键名，与 SQL 里的列名可以不同名。
 */
import type { NoticeDescriptionPreview, NoticePlatformQuote } from "./notice-api";

export interface NoticeListItem {
  noticePk: number;
  noticeId: string;
  sourceUrl?: string | null;
  reference?: string | null;
  title: string;
  titleCn?: string | null;
  description?: string | null;
  descriptionCn?: string | null;
  contentLevel?: string | null;
  industry?: string | null;
  publishedTs?: number | null;
  deadlineTs?: number | null;
  deadlineState?: string | null;
  deadlineType?: string | null;
  deadlineTimezone?: string | null;
  timezoneSource?: string | null;
  countryCode?: string | null;
  countryCodes?: string[] | null;
  noticeTypeCode?: string | null;
  platformName?: string | null;
  buyerName?: string | null;
  buyerNameCn?: string | null;
  estimatedValue?: string | number | null;
  currencyCode?: string | null;
  contacts?: NoticeContact[] | null;
  attachments?: NoticeAttachment[] | null;
  externalLinks?: NoticeAttachment[] | null;
  registrationLevel?: string | null;
  beneficiaryCountries?: string | null;
  updatedAt?: number | null;
  isOpportunity?: number | boolean | null;

  // 搜索/翻译/门控补充字段（接口计算或由关联表补，不是服务表列）
  agencyI18n?: string;
  titleI18n?: string;
  descriptionI18n?: string;
  titleEn?: string;
  descriptionEn?: string;
  backbonePath?: string;
  coreLocked?: boolean;
  breakdownFileCount?: number;
  contactCount?: number;
  matchScore?: number;
  matchTier?: string;
  recoReasons?: string[];
  descriptionTruncated?: number | boolean;
  /** 采购说明免费试读片段（未解锁完整说明时由服务端下发） */
  descriptionPreview?: NoticeDescriptionPreview | null;
  reportAvailable?: boolean;
  reportUrl?: string;
}

/** 解锁详情级补充字段（资格/报告仍由商机表补） */
export interface NoticeDetailFields {
  platform?: { canonical: string; code: string | null; zh: string } | null;
  /** 平台 RFQ 报价入口；外部采集公告为 null */
  platformQuote?: NoticePlatformQuote | null;
  /**
 * 结构化资格要求（服务端取 `notice_requirement` 当前生效抽取批次）。
   * 空数组/缺省 = 该公告尚未抽取（不是"公告无要求"）。
   */
  requirements?: NoticeRequirementItem[];
  /** 仅资格条件权益放行时下发：coreLocked 仍为 true，只含资格字段 */
  qualificationAccess?: boolean;
  /** 仅原始文件权益放行时下发：coreLocked 仍为 true，只含附件/外链字段 */
  fileAccess?: boolean;
  aiProducts?: unknown;
  aiAnalysis?: Record<string, unknown>;
  deadlineTimezone?: string | null;
  descriptionOther?: string;
  originalDescription?: string;
  /** 贸易术语原文（EXW/FOB/CIF/DDP，也可能是「见标书文档」等自由文本）——解锁详情级 */
  incoterm?: string | null;
  /** 付款方式原文（如「30% 预付 + 70% 见提单」）——解锁详情级 */
  paymentTerms?: string | null;
  /** 交付期（天）：合同生效→交付——解锁详情级 */
  deliveryDaysRequired?: number | null;
  /** 合同工期/服务期（天）——解锁详情级 */
  contractDurationDays?: number | null;
  /** 次要时间点（UTC 秒）：{questionsDeadline?, siteVisit?, award?, deliveryRaw?}——解锁详情级 */
  timeline?: Record<string, unknown> | null;
}

/** 公告资格要求项（对应 notice_requirement 一行） */
export interface NoticeRequirementItem {
  /** 同一版本内稳定序号（跨版本复用） */
  seq: number;
  /** certification/experience/financial/personnel/localization/registration/technical/
   *  commercial/delivery/submission/bond/language/warranty/other */
  type: string;
  /** mandatory=废标项·scored=评分项·preferred=加分项 */
  importance: string;
  /** 业务可读标题（抽不出结构化值时，标题即唯一可读内容） */
  title: string;
  /** 公告原文片段（证据锚点，前端折叠展示） */
  rawText?: string;
  /** 抽取置信度 0~1；< 0.6 前端标"待核验" */
  confidence?: number | null;
}

export interface NoticeDetailItem extends NoticeListItem, NoticeDetailFields {}
export type NoticeItem = NoticeDetailItem;

/** 公告联系人 */
export interface NoticeContact {
  name?: string;
  title?: string;
  role?: string;
  email?: string;
  phone?: string;
  organization?: string;
}

/** 公告文件 / 外部链接 */
export interface NoticeAttachment {
  name?: string;
  title?: string;
  label?: string;
  url?: string;
  link?: string;
  type?: string;
}

export interface NoticeResponse {
  items?: NoticeItem[];
  total?: number;
  page?: number;
  /** 分页元数据：按命名红线② 口径允许 snake（与请求参数 page_size 同名同义）。
   *  2026-10-28：路由信封改为显式列举后，spread 漏出来的同值 `pageSize` 已撤——
   *  同一名值不双发，不做 camel↔snake 桥。 */
  page_size?: number;
  /** 推荐模式 A/B 桶标记 */
  variant?: string;
  /** 检索降级路径（服务侧诊断键，全 src 无读取方，留着供排障看响应） */
  fallback?: "no_prefs" | "no_match" | "mysql_degraded" | "none";
  /**
   * 高级关键词因未授权而被退化为基础词。
   * 与 needsIndustrySelection 都是状态标志（非分页元数据），因此按红线② 用 camelCase。
   * ⚠ 全仓暂无读取方：服务端已发旗标，前端尚未把它接成提示 UI。
   */
  advancedDegraded?: boolean;
  /** 检索范围不足以给出有意义的结果，需先选行业 */
  needsIndustrySelection?: boolean;
  matchRelaxed?: boolean;
}

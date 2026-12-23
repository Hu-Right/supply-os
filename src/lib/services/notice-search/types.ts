/**
 * 公采搜索类型定义
 * Notice search type definitions
 *
 * @module server/services/notice-search/types
 */

export interface NoticeSearchParams {
  page: number;
  pageSize: number;
  codeId?: number;
  q?: string;
  country?: string;
  agency?: string;
  deadlineFrom?: string;
  deadlineTo?: string;
  sort?: string;
  deadlineWithinDays?: number;
  noticeType?: string;
  featuredOnly?: boolean;
  /** 当前用户 locale（用于 LEFT JOIN 翻译表返回 title_i18n/description_i18n） */
  locale?: string;
}

export interface NoticeSearchResult {
  items: unknown[];
  total: number;
  page: number;
  pageSize: number;
}

export interface NoticeStatsResult {
  /** 新表准入总量（COUNT(*) FROM notice；≠ 抓取总量，旧 bid_notices 为 1,232,491，2026-12-03 起） */
  total: number;
  /** 有效机会总量：读新主表 notice（lifecycle=1 且未过期） */
  active: number;
  /** 有效机会中已挂品目标签（notice_ugt_label）的数量，与 active 同一主表口径 */
  bridged: number;
  /** 有效机会中精选数：读新主表 notice.is_opportunity（旧商机结果 + 抽取确认的并集，
   *  与首页热门商机 featured=1 的检索口径同源） */
  featured: number;
  /** active - bridged */
  bridgeGap: number;
  /** 未来 30 天内截止的有效机会数（notice.deadline_at 范围） */
  deadlineIn30d: number;
  /** 含可下载附件的有效机会数：notice_doc 子表存在行（等价旧 has_attachments=1） */
  withOriginalDocs: number;
  /** 覆盖国家/地区数（首页「数据源/API」）：notice.country_code 去重（主国家 ISO2 口径，读侧零归一化） */
  countryCount: number;
}

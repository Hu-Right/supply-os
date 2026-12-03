/**
 * 首页公告卡（新主表 notice 口径）
 *
 * @module types/home-notice
 * @description 首页三栏「热门商机 / 最新 RFQ」的卡片契约。字段名直接对应
 *              notice 主表的新列，不再经过 notice_public 的旧视图。
 */
export interface HomeNoticeCard {
  id: number;
  sourceNoticeId: string;
  titleOrig: string;
  procurementType: number;
  countryCode: string | null;
  buyerNameRaw: string | null;
  buyerNameZh: string | null;
  deadlineAt: number | null;
  deadlineType: number;
  deadlinePrecision: number;
  deadlineTimezone: string | null;
  timezoneSource: number;
  /** mysql2 对 DECIMAL 返回字符串 */
  amountValue: string | null;
  amountCurrency: string | null;
}

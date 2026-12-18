/**
 * 站内公告编号（notice.id）搜索词识别 —— 纯函数
 *
 * @module lib/services/notice-v2/notice-id-query
 * @description 搜索框输入「纯数字」或「#数字」时，一律按 notice 主键精确点查；
 *              不再用源站公告编号（source_notice_id）或采购方参考号（buyer_reference）
 *              匹配数字——编号搜索只有站内主键一个口径。
 *              只认整串，不做子串匹配：标题里的年份、金额等数字不能被当成编号；
 *              也不接受 0/前导零/超过 JS 安全整数范围的值（主键是 bigint unsigned）。
 */

/** 把搜索词解析为站内公告主键；不是整串编号形态则返回 null */
export function parseNoticeIdQuery(q: unknown): number | null {
  const s = String(q ?? "").trim();
  const m = /^#?([1-9]\d{0,15})$/.exec(s);
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) ? id : null;
}

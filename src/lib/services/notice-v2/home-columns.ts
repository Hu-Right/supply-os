/**
 * 首页三栏「热门商机 / 最新 RFQ」——新主表 notice 取数
 *
 * @module lib/services/notice-v2/home-columns
 * @description 2026-12-03 从 notice_public 切到新主表 notice：
 *              - 热门商机：notice.is_opportunity = 1（旧商机结果 + 抽取确认并集）
 *              - 最新 RFQ：notice.procurement_type = 3（询价）
 *              - 只取卡片字段，不 JOIN、不走 Meili、不写检索日志。
 *              字段与列表页共用 columns.ts，避免两处口径漂移。
 */
import "server-only";
import type { Pool } from "mysql2/promise";
import type { HomeNoticeCard } from "@/types/home-notice";
import {
  NOTICE_ACTIVE,
  COLUMN_WHERE,
  NOTICE_CARD_SELECT,
  type NoticeV2ColumnKind,
} from "./columns";

export type HomeNoticeColumnKind = NoticeV2ColumnKind;

/**
 * 读取首页某一栏的公告卡（默认 20 条）。
 * 公开面只取 title_orig，不取 title_zh——首页是匿名/ISR，不泄漏付费译文。
 */
export async function getHomeNoticeColumn(
  pool: Pool,
  kind: HomeNoticeColumnKind,
  limit = 20,
): Promise<HomeNoticeCard[]> {
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 20, 1), 20);
  const [rows] = await pool.query(
    `SELECT ${NOTICE_CARD_SELECT}
       FROM notice n
      WHERE ${COLUMN_WHERE[kind]} AND ${NOTICE_ACTIVE}
      ORDER BY n.id DESC
      LIMIT ?`,
    [safeLimit],
  );
  return rows as HomeNoticeCard[];
}

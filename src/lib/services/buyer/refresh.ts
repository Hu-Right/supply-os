/**
 * 买家数据变更后的投影刷新编排
 *
 * @module lib/services/buyer/refresh
 * @description 2026-12-03 切新主表：直接更新 notice.buyer_name_raw/zh，
 *              再同步 Meili；不再重建 notice_public。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { syncNoticeIds } from "../meilisearch";
import { refreshNoticeBuyerNames } from "./entity-index";

/** 单次 IN 查询上限（notice_pk 无 buyer_id 索引时也避免构造超长语句） */
const BUYER_IDS_CHUNK = 1000;

export interface BuyerRefreshResult {
  /** 实际参与重建的公告 id（去重后） */
  noticeIds: number[];
  /** 服务表重写行数（不可准入行会被丢弃，可能小于 noticeIds.length） */
  rewritten: number;
  /** 同步到检索索引的行数（syncNoticeIds 的返回值；宽表退役前这里是宽表重算行数） */
  wideSynced: number;
}

/** 按 buyer_id 反查其名下公告 id（新主表口径，分块 IN，避免超长 SQL） */
async function noticeIdsOfBuyers(pool: Pool, buyerIds: number[]): Promise<number[]> {
  const ids = new Set<number>();
  for (let i = 0; i < buyerIds.length; i += BUYER_IDS_CHUNK) {
    const chunk = buyerIds.slice(i, i + BUYER_IDS_CHUNK);
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM notice WHERE buyer_id IN (${chunk.map(() => "?").join(",")})`,
      chunk
    );
    for (const r of rows) ids.add(Number(r.id));
  }
  return [...ids];
}

/**
 * 买家数据变更后刷新服务表投影 + 检索索引（宽表 notice_search 已于 2026-11-28 退役）。
 *
 * @param opts.buyerIds buyer 实体 id（改名/合并/补中文名后）
 * @param opts.noticeIds 直接指定公告 id（按别名反查、或批量修数时）
 *                      两者都为空则不做任何事（不隐式全表重建）。
 */
export async function refreshBuyerProjection(
  pool: Pool,
  opts: { buyerIds?: number[]; noticeIds?: number[] } = {}
): Promise<BuyerRefreshResult> {
  const noticeIds = new Set<number>(opts.noticeIds ?? []);
  if (opts.buyerIds && opts.buyerIds.length > 0) {
    for (const id of await noticeIdsOfBuyers(pool, [...new Set(opts.buyerIds)])) noticeIds.add(id);
  }
  const ids = [...noticeIds];
  if (ids.length === 0) {
    return { noticeIds: [], rewritten: 0, wideSynced: 0 };
  }

  // ① 新主表快照：买家改名/合并后刷新 notice.buyer_name_raw/zh（buyer 表 SQL 收在 entity-index）
  const rewritten = await refreshNoticeBuyerNames(pool, ids);
  // ② Meili 增量同步（读 notice 新文档）
  const { synced } = await syncNoticeIds(pool, ids);

  console.log(
    `[buyer-refresh] 买家数据变更回填：公告 ${ids.length} · notice ${rewritten} · Meili ${synced}`
  );
  return { noticeIds: ids, rewritten, wideSynced: synced };
}

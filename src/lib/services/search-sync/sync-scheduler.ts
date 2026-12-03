/**
 * 平台公告对账调度 —— 已随旧 notice_public 平台写入口退役
 *
 * @module lib/services/search-sync/sync-scheduler
 * @description 2026-12-03：平台 RFQ 的旧写入口仍落 bid_notices/notice_public，
 *              但新主表 notice 当前没有任何 platform 行；旧对账器只读旧表，
 *              且 notice_public 里 platform 行数为 0，故直接退役，不再启动轮询。
 *              平台写入切到 notice 后，应改为对 notice.lifecycle/visibility 的对账。
 */
import type { Pool } from "mysql2/promise";

export interface PublicSyncOptions {
  /** 保留兼容参数；当前无轮询 */
  reconcileIntervalMs?: number;
}

/** 兼容入口：返回空停止函数。 */
export function startPublicSync(_pool: Pool, _options: PublicSyncOptions = {}): () => void {
  return () => {};
}

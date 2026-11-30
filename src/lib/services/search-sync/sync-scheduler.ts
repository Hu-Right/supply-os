/**
 * 服务表（主存储）对账调度
 *
 * @module lib/services/search-sync/sync-scheduler
 * @description 2026-11-30 架构切换：`notice_public` 从「构建器生成的派生表」改为**主存储**，
 *              增量写入由 `daily-sync` 收尾调用 `scripts/tools/notice-ingest.ts` 完成
 *              （只写原文与归一列，不覆盖抽取/翻译列），应用内不再做整表重建。
 *
 *              本模块只保留**对账**职责：
 *              - 平台公告状态漂移（审核发布/下架）→ 补 ingest 或清行 + 下架索引；
 *              - 不再有 30 秒增量重建定时器（避免与 daily-sync 双跑）。
 */
import type { Pool } from "mysql2/promise";
import { deletePublicRows } from "../notice-public/build";
import { ingestNoticeIds } from "../notice-public/ingest";
import { detectPlatformStatusDrift } from "../notice-public/platform-drift";
import { syncNoticeIds } from "../meilisearch";
import { purgeNoticeSearch } from "../search-visibility/purge";

export interface PublicSyncOptions {
  /** 平台状态对账间隔（毫秒），默认 10 分钟 */
  reconcileIntervalMs?: number;
}

/**
 * 启动平台公告对账调度。
 * @returns 停止函数
 */
export function startPublicSync(pool: Pool, options: PublicSyncOptions = {}): () => void {
  const reconcileIntervalMs = options.reconcileIntervalMs ?? 10 * 60 * 1000;
  let stopped = false;
  let running = false;
  const stopFns: Array<() => void> = [];

  const reconcile = setInterval(async () => {
    if (stopped || running) return;
    running = true;
    try {
      const drift = await detectPlatformStatusDrift(pool);
      if (drift.toPurge.length > 0) {
        await deletePublicRows(pool, drift.toPurge);
        await purgeNoticeSearch(pool, drift.toPurge);
      }
      if (drift.toSync.length > 0) {
        const result = await ingestNoticeIds(pool, drift.toSync);
        if (result.writtenIds.length > 0) await syncNoticeIds(pool, result.writtenIds);
      }
      if (drift.toPurge.length > 0 || drift.toSync.length > 0) {
        console.log(
          `[public-sync] 平台公告对账：补建=${drift.toSync.length} · 下架=${drift.toPurge.length}`,
        );
      }
    } catch (err) {
      console.warn("[public-sync] 平台公告对账异常（下轮再试）:", (err as Error).message);
    } finally {
      running = false;
    }
  }, reconcileIntervalMs);
  stopFns.push(() => clearInterval(reconcile));

  return () => {
    stopped = true;
    stopFns.forEach((fn) => fn());
    stopFns.length = 0;
  };
}

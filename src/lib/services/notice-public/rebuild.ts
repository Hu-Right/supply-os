/**
 * 服务表（主存储）增量写入 —— 应用内入口
 *
 * @module lib/services/notice-public/rebuild
 * @description 2026-11-30 架构切换后，服务表是**主存储**，不再是构建产物：
 *              - 本模块只做「选行 → ingest → ghost 清理 → 买家候选同步」；
 *              - 写入委托 `ingest.ts`（只写原文 + 归一列），不再整行生成，
 *                因此不会覆盖翻译列（title_cn）与拆解列（description_cn/时间链/商业条款）；
 *              - 翻译链路（`notice_translations`）退役后，这里不再有译文水位逻辑。
 *
 *              调用方：应用内对账、买家改名刷新（`buyer/refresh`）、运维 CLI。
 */
import type { Pool } from "mysql2/promise";
import {
  deletePublicRows,
  selectChangedPublicIds,
  selectPublicGhostIds,
} from "./build";
import { ingestNoticeIds } from "./ingest";
import { syncBuyerCandidates } from "../buyer/candidates";

export interface RebuildResult {
  selected: number;
  written: number;
  pruned: number;
  /** 本轮实际写入/撤下的 notice_pk（供检索侧按 id 增量同步 Meili） */
  ids: number[];
  /** 未执行的原因（单飞中 / 节流窗口内） */
  skipped?: "running" | "throttled";
}

/** 节流窗口：对账定时器高频触发时防止全库不等式选行刷屏；手动兜底脚本 force 调用同样受此约束 */
const MIN_INTERVAL_MS = Number(process.env.NOTICE_PUBLIC_REBUILD_MIN_INTERVAL_MS || 10 * 60 * 1000);

let _running = false;
let _lastRunAt = 0;

/**
 * 增量写入：主表/商机/标题侧变更 → ingest → 清理 ghost 行。
 *
 * @param opts.force 跳过节流窗口（手动 CLI / 同步兜底脚本用）
 * @param opts.prune 是否清理「主表已无」的 ghost 行，默认 true。
 */
export async function rebuildNoticePublicChanged(
  pool: Pool,
  opts: { force?: boolean; prune?: boolean } = {},
): Promise<RebuildResult> {
  if (_running) return { selected: 0, written: 0, pruned: 0, ids: [], skipped: "running" };
  if (!opts.force && Date.now() - _lastRunAt < MIN_INTERVAL_MS) {
    return { selected: 0, written: 0, pruned: 0, ids: [], skipped: "throttled" };
  }
  _running = true;
  const t0 = Date.now();
  try {
    const changedIds = await selectChangedPublicIds(pool);
    const result = await ingestNoticeIds(pool, changedIds);
    const ghostIds = opts.prune === false ? [] : await selectPublicGhostIds(pool);
    const pruned = ghostIds.length > 0 ? await deletePublicRows(pool, ghostIds) : 0;
    const ids = [...new Set([...result.writtenIds, ...result.deletedIds])];
    if (changedIds.length > 0 || ghostIds.length > 0) {
      console.log(
        `[notice-public] 增量 ingest：选行 ${changedIds.length} · 写入 ${result.written} · 清理 ${pruned}（${((Date.now() - t0) / 1000).toFixed(1)}s）`,
      );
      await syncBuyerCandidates(pool).catch((err: unknown) => {
        console.warn("[notice-public] buyer_candidate 同步失败:", (err as Error).message);
      });
    }
    return { selected: changedIds.length, written: result.written, pruned, ids };
  } finally {
    // 失败也走节流：避免持续写失败时每个对账 tick 都重跑昂贵选行
    _running = false;
    _lastRunAt = Date.now();
  }
}

/**
 * 按显式 notice_pk 列表刷新服务表行（买家改名/合并后使用）。
 *
 * 只写 ingest 列（buyer_id / buyer_name / buyer_name_cn 等），
 * 不会覆盖翻译与拆解成果——这是服务表转主存储后的关键约束。
 *
 * @returns 实际写入行数（不可准入/无编号行会被跳过）
 */
export async function rebuildPublicRowsByIds(pool: Pool, ids: number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const t0 = Date.now();
  const result = await ingestNoticeIds(pool, ids);
  console.log(
    `[notice-public] 按 id 刷新：选中 ${ids.length} · 写入 ${result.written}（${((Date.now() - t0) / 1000).toFixed(1)}s）`,
  );
  return result.written;
}

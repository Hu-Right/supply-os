/**
 * Meilisearch 文档同步
 * Meilisearch document sync (full + incremental)
 *
 * @module server/services/meilisearch/sync
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { TasksOrBatchesQuery } from "meilisearch";
import { WIDE_LIMITS, truncate } from "../../utils/notice-field-limits";
import { PIPELINE_EXPIRY_GRACE_SECONDS, isStablyExpired } from "../../utils/notice-expired";
import { getClient, isHealthy, tryRecover, getIndexName, buildNoticeIndexSettings } from "./client";


/**
 * 索引准入片段（2026-12-03 切新主表 notice）：只灌「查询侧能命中」的文档。
 *
 * 查询侧 `notice-v2/unified-search` 的固定过滤是 `lifecycle = 1`，所以：
 *   · `lifecycle <> 1`（awarded / withdrawn）不进索引——就算灌进去也永远搜不到，
 *     只会占索引体积（当前 30,565 条）；
 *   · 稳定过期（有截止且超过 30 天清退余量）不灌——口径与 `utils/notice-expired`
 *     同源，避免「先灌死行再删」两段式空转；
 *   · `visibility <> 1`（targeted）不进公开索引。
 */
export const NOTICE_SYNC_ADMISSION =
  `(n.lifecycle = 1 AND n.visibility = 1 ` +
  `AND NOT (n.deadline_at > 0 AND n.deadline_at < UNIX_TIMESTAMP() - ${PIPELINE_EXPIRY_GRACE_SECONDS}))`;

// ── 机构归一：Meili 从宽表读已归好的 buyer_name（buyer_group 维度 2026-10-31 退役）。
//（2026-10-31 机构口径收敛：买家实体匹配唯一入口见 buyer/entity-index；旧 agency_aliases 已退役）──

// ── 支持的语言列表：唯一来源 utils/languages ──
//（#8：normalizeNoticeType 已迁至 utils/notice-type.ts，本文件仅保留同步职责）

/**
 * 构建同步文档（2026-12-03 切新主表 notice）
 *
 * 文档字段 = 新主表语义，不再有服务表的字符串类型码：
 *   · `procurement_type` / `notice_kind` 数字枚举直接进索引（查询侧 filter 用数字）；
 *   · `deadline_at` 沿用「0 = 无截止」的索引内部约定，`has_deadline` 只服务排序；
 *   · `item_codes` 是公告级品目码数组（notice_item_code），替代旧 backbone_path 拆数组；
 *   · `id` = notice.id（Meili primaryKey 契约，与站点所有链接同一 id 语义）。
 */
export function buildSyncDocFromNotice(r: RowDataPacket) {
  // 国别：ISO2 主国家 + 多国 facet（展示国名由前端按码查表）
  const countryCodes = Array.isArray(r.country_codes)
    ? (r.country_codes as unknown[]).map((c) => String(c))
    : String(r.country_codes ?? "")
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((s) => s.replace(/["'\s]/g, ""))
        .filter(Boolean);
  // 品目码：JSON_ARRAYAGG 返回数组（mysql2 已解析）或 JSON 字符串
  const itemCodes = Array.isArray(r.item_codes)
    ? (r.item_codes as unknown[]).map((c) => String(c))
    : String(r.item_codes ?? "")
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((s) => s.replace(/["'\s]/g, ""))
        .filter(Boolean);
  const deadlineAt = Number(r.deadline_at) || 0;

  return {
    id: Number(r.id),
    source_notice_id: String(r.source_notice_id || ""),
    reference: String(r.reference || ""),
    title_orig: String(r.title_orig || ""),
    content_orig: truncate(r.content_orig, WIDE_LIMITS.description),
    title_zh: String(r.title_zh || ""),
    content_zh: truncate(r.content_zh ?? "", WIDE_LIMITS.description),
    country_code: String(r.country_code || ""),
    country_codes: countryCodes,
    buyer_name_raw: String(r.buyer_name_raw || ""),
    buyer_name_zh: String(r.buyer_name_zh || ""),
    procurement_type: Number(r.procurement_type) || 0,
    notice_kind: Number(r.notice_kind) || 0,
    deadline_at: deadlineAt,
    has_deadline: deadlineAt ? 1 : 0,
    deadline_precision: Number(r.deadline_precision) || 0,
    deadline_state: Number(r.deadline_state) || 0,
    deadline_type: Number(r.deadline_type) || 0,
    published_at: Number(r.published_at) || 0,
    lifecycle: Number(r.lifecycle) || 0,
    is_opportunity: Number(r.is_opportunity) ? 1 : 0,
    amount_value: Number(r.amount_value) || 0,
    amount_currency: String(r.amount_currency || ""),
    platform_id: Number(r.platform_id) || 0,
    has_attachments: Number(r.has_attachments) ? 1 : 0,
    item_codes: itemCodes,
  };
}

/**
 * 新主表同步 SQL（单表 + 两个按主键点查的子查询）。
 *
 * `item_codes` / `has_attachments` 用相关子查询而非 JOIN：两者都走
 * `notice_item_code.uk_notice_code(notice_id, code)` / `notice_doc.idx_notice` 前缀，
 * 787K 行全量重建时是索引点查；JOIN + GROUP BY 反而会物化大中间结果。
 */
export const NOTICE_SYNC_SQL = `
  SELECT n.id AS id,
         n.source_notice_id AS source_notice_id,
         n.buyer_reference AS reference,
         n.title_orig AS title_orig,
         n.title_zh AS title_zh,
         n.content_orig AS content_orig,
         n.content_zh AS content_zh,
         n.country_code AS country_code,
         n.country_codes AS country_codes,
         n.buyer_name_raw AS buyer_name_raw,
         n.buyer_name_zh AS buyer_name_zh,
         n.procurement_type AS procurement_type,
         n.notice_kind AS notice_kind,
         n.deadline_at AS deadline_at,
         n.deadline_precision AS deadline_precision,
         n.deadline_state AS deadline_state,
         n.deadline_type AS deadline_type,
         n.published_at AS published_at,
         n.lifecycle AS lifecycle,
         n.visibility AS visibility,
         n.is_opportunity AS is_opportunity,
         n.amount_value AS amount_value,
         n.amount_currency AS amount_currency,
         n.platform_id AS platform_id,
         n.last_fetched_at AS last_fetched_at,
         EXISTS (SELECT 1 FROM notice_doc d WHERE d.notice_id = n.id) AS has_attachments,
         (SELECT JSON_ARRAYAGG(c.code) FROM notice_item_code c WHERE c.notice_id = n.id) AS item_codes
    FROM notice n
`;

/**
 * 全量同步：构建临时索引 → swapIndexes 原子切换 → 清理旧索引。
 * P2-13 安全修复：旧实现先 deleteAllDocuments 再写入，重建期间搜索命中空索引；
 * 现改为在临时索引上全量构建完成后原子切换，切换前旧索引持续可查，零空白期。
 * 失败时仅清理临时索引，旧索引毫发无损。
 * 降级演练修复：多调用方并发调用时加全局并发锁，重复调用直接跳过。
 *
 * [2026-08-29 P1-A] swap 快照窗口防护：fullSync 进行期间，事件/对账级联
 * （syncNoticeIds）直写主索引的变更会被 swap 用 tmp 快照整体回滚。
 * 现改为暂存到 _pendingDuringFullSync，fullSync 结束（swap 后或失败后）统一补写。
 */
let _fullSyncRunning = false;

/** fullSync 期间暂存的级联变更 ID（swap 后统一补写，防止快照回滚丢失） */
const _pendingDuringFullSync = new Set<number>();

/** 是否有 fullSync 正在执行（编排器可据此路由降级） */
export function isFullSyncRunning(): boolean {
  return _fullSyncRunning;
}


/** 隧道/远端库偶发断连：单次查询重试（全量重建 60 万行时尤其常见），避免整轮重建作废 */
async function queryWithTransientRetry<T = unknown>(
  pool: Pool,
  sql: string,
  params: unknown[],
  attempts = 8,
): Promise<[T, unknown]> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return (await pool.query(sql, params)) as unknown as [T, unknown];
    } catch (err) {
      lastErr = err;
      const code = String((err as { code?: string }).code ?? "");
      const msg = String((err as Error).message ?? "");
      const transient = ["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EHOSTUNREACH", "PROTOCOL_SEQUENCE_TIMEOUT"].includes(code)
        || /Connection lost|server closed the connection|read ECONNRESET|ECONNREFUSED/i.test(msg);
      if (!transient || i === attempts - 1) throw err;
      // SSH 隧道容器崩溃重启一般 5–20s：指数退避把整轮重建从"一次断连全废"救回来
      const waitMs = Math.min(30_000, 800 * 2 ** i);
      console.warn(`[meilisearch] 同步查询断连，重试 ${i + 1}/${attempts}（等待 ${waitMs}ms）: ${msg.slice(0, 120)}`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

export async function fullSync(pool: Pool): Promise<{ synced: number; elapsed: number; lastId: number }> {
  const client = getClient();
  if (!client || !isHealthy()) return { synced: 0, elapsed: 0, lastId: 0 };
  if (_fullSyncRunning) {
    console.warn("[meilisearch] fullSync 已在执行中，跳过重复调用");
    return { synced: 0, elapsed: 0, lastId: 0 };
  }
  _fullSyncRunning = true;
  const INDEX_NAME = getIndexName();
  // P2-13：临时索引名带时间戳，避免与上次残留同名冲突
  const TMP_INDEX = `${INDEX_NAME}_tmp_${Date.now()}`;
  const start = Date.now();

  try {
    // ── Step 0：清理陈旧的 tmp 残留索引（上次失败保留供诊断的 / 异常遗留的）──
    // [P2-C] 失败路径不再立即删除 tmp（保留诊断），靠此处下次启动时回收，防 400MB 级残留累积
    try {
      const stale = await client.getIndexes({ limit: 100 });
      for (const idx of stale.results as Array<{ uid: string }>) {
        if (idx.uid.startsWith(`${INDEX_NAME}_tmp_`) && idx.uid !== TMP_INDEX) {
          await client.deleteIndex(idx.uid).catch(() => {});
          console.log(`[meilisearch] fullSync: 清理陈旧临时索引 ${idx.uid}`);
        }
      }
    } catch {
      // 列举失败不阻断全量同步
    }

    // ── Step 1：创建临时索引并应用与主索引同源的设置 ──
    try {
      await client.createIndex(TMP_INDEX, { primaryKey: "id" });
    } catch {
      // 幂等：已存在或任务冲突忽略
    }
    await client.index(TMP_INDEX).updateSettings(buildNoticeIndexSettings());
    console.log(`[meilisearch] fullSync: 构建临时索引 ${TMP_INDEX}（旧索引保持可查）...`);

    // ── Step 2：从宽表分批写入临时索引 ──
    // 隧道/远端库上 5000 行一次读容易超时断连：默认降到 2000，可用 MEILI_FULLSYNC_BATCH 覆盖
    const BATCH = Math.max(200, Number(process.env.MEILI_FULLSYNC_BATCH || 2000));
    const MEILI_BATCH = 500;  // Meilisearch 单次写入文档数（增大以减少 HTTP 轮次）
    let lastId = 0;
    let totalSynced = 0;

    while (true) {
      const [rows] = await queryWithTransientRetry<RowDataPacket[]>(
        pool,
        NOTICE_SYNC_SQL + " WHERE n.id > ? AND " + NOTICE_SYNC_ADMISSION + " ORDER BY n.id ASC LIMIT ?",
        [lastId, BATCH]
      );

      const docs = (rows as RowDataPacket[]).map((r) => buildSyncDocFromNotice(r));
      if (docs.length === 0) break;

      // addDocumentsInBatches 返回 Promise 数组，需 Promise.all 正确等待全部入队
      await Promise.all(client.index(TMP_INDEX).addDocumentsInBatches(docs, MEILI_BATCH, { primaryKey: "id" }));
      totalSynced += docs.length;
      lastId = docs[docs.length - 1].id;
      if (totalSynced % 50000 < BATCH) console.log(`[meilisearch] fullSync 进度：${totalSynced} 条（lastId=${lastId}）`);

      if (docs.length < BATCH) break;
    }

    // ── Step 3：等待临时索引文档处理就绪（addDocuments 仅保证入队）──
    // [P2-C] 同时监测 Meili 端失败任务：addDocuments 入队成功 ≠ 消费成功，
    //        部分批次被拒时唯一旧结局是空转 30 分钟超时后全部丢弃重跑
    const indexStart = Date.now();
    while (true) {
      try {
        const stats = await client.index(TMP_INDEX).getStats();
        if (stats.numberOfDocuments >= totalSynced) break;
      } catch {
        // 统计失败（瞬时）忽略，继续等待
      }
      // 失败任务检查：全新 tmp 索引上出现任何 failed 任务均属异常（文档被拒/超限）
      try {
        const failed = await client.tasks.getTasks({ indexUids: [TMP_INDEX], statuses: ["failed"] } as TasksOrBatchesQuery);
        const failedResults = failed.results ?? [];
        const failedCount = failedResults.length;
        if (failedCount > 0) {
          const errMsg = failedResults[0]?.error?.message || "unknown";
          throw new Error(`TMP_INDEX_TASK_FAILURES(${failedCount}): ${String(errMsg)}`);
        }
      } catch (e) {
        if ((e as Error).message.startsWith("TMP_INDEX_TASK_FAILURES")) throw e;
        // getTasks 查询失败（瞬时）忽略
      }
      if (Date.now() - indexStart > 30 * 60 * 1000) {
        console.warn("[meilisearch] fullSync: 等待临时索引就绪超时（30 分钟），放弃切换");
        throw new Error("TMP_INDEX_NOT_READY_TIMEOUT");
      }
      await new Promise((r) => setTimeout(r, 3000));
    }

    // ── Step 4：原子切换（切换前查询持续命中旧索引，零空白期）──
    // rename: false 为 SDK IndexSwap 类型必填字段（Meili 端忽略其值）
    await client.swapIndexes([{ indexes: [INDEX_NAME, TMP_INDEX], rename: false }]);
    // 等待 swap 任务生效：主索引文档数达到目标值（最多 60s）
    const swapStart = Date.now();
    while (Date.now() - swapStart < 60_000) {
      try {
        const stats = await client.index(INDEX_NAME).getStats();
        if (stats.numberOfDocuments >= totalSynced) break;
      } catch {
        // 瞬时失败忽略
      }
      await new Promise((r) => setTimeout(r, 1000));
    }

    // ── Step 5：清理旧索引（swap 后临时索引名持有旧数据）──
    try {
      await client.deleteIndex(TMP_INDEX);
    } catch {
      // 清理失败不影响可用性，仅残留一个旧索引
      console.warn(`[meilisearch] fullSync: 旧索引 ${TMP_INDEX} 清理失败，可手动删除`);
    }

    const elapsed = Date.now() - start;
    console.log(`[meilisearch] fullSync 完成: ${totalSynced} 条文档, ${elapsed}ms`);
    return { synced: totalSynced, elapsed, lastId };
  } catch (err) {
    console.error("[meilisearch] fullSync failed:", (err as Error).message);
    // [P2-C] 失败路径保留 tmp 索引供诊断（20 万级文档重跑代价高，先查因）；
    // 陈旧残留由下次 fullSync 的 Step 0 自动回收
    console.warn(`[meilisearch] fullSync: 临时索引 ${TMP_INDEX} 已保留供诊断，下次全量同步时自动清理`);
    return { synced: 0, elapsed: Date.now() - start, lastId: 0 };
  } finally {
    _fullSyncRunning = false;
    // [P1-A] swap 后（或失败后）统一补写 fullSync 期间暂存的级联变更：
    // 此时 _fullSyncRunning 已置 false，syncNoticeIds 守卫放行，写入的是
    // swap 后的主索引（新快照），变更不再被回滚
    if (_pendingDuringFullSync.size > 0) {
      const pending = Array.from(_pendingDuringFullSync);
      _pendingDuringFullSync.clear();
      console.log(`[meilisearch] fullSync 结束，补写期间暂存的 ${pending.length} 条级联变更`);
      void syncNoticeIds(pool, pending).catch((e) => {
        console.warn("[meilisearch] 暂存变更补写失败（交由定时对账兜底）:", (e as Error).message);
      });
    }
  }
}

/**
 * 增量同步：从宽表同步 id > watermark 的新增记录
 */

/** 增量水位推进：只认 notice.id（与索引主键、站点链接同一 id 语义），并吞掉历史 NaN 水位 */
export function nextIncrementalWatermark(rows: readonly RowDataPacket[], watermark: number): number {
  let next = Number.isFinite(watermark) ? watermark : 0;
  for (const r of rows) {
    const id = Number(r.id);
    if (Number.isFinite(id) && id > next) next = id;
  }
  return next;
}

export async function incrementalSync(
  pool: Pool,
  watermark: number
): Promise<{ synced: number; newWatermark: number }> {
  const client = getClient();
  if (!client || !isHealthy()) return { synced: 0, newWatermark: watermark };
  // 历史脏水位（NaN）会让 mysql2 把参数渲染成裸 NaN，直接 SQL 报错；此处收敛为 0
  const safeWatermark = Number.isFinite(watermark) ? watermark : 0;
  const INDEX_NAME = getIndexName();

  try {
    const [newRows] = await pool.query(
      NOTICE_SYNC_SQL + " WHERE n.id > ? AND " + NOTICE_SYNC_ADMISSION + " ORDER BY n.id ASC LIMIT 5000",
      [safeWatermark]
    );

    // 近 10 分钟被重抓/归一的行：新主表用 last_fetched_at 当刷新水位
    // （旧服务表的 updated_at 是「各输入水位最大值」，notice 上没有该派生列）
    let updatedRaw: RowDataPacket[] = [];
    try {
      const [updatedRows] = await pool.query(
        NOTICE_SYNC_SQL +
          " WHERE n.last_fetched_at >= UNIX_TIMESTAMP() - 600 AND " +
          NOTICE_SYNC_ADMISSION +
          " ORDER BY n.id ASC LIMIT 2000",
        []
      );
      updatedRaw = updatedRows as RowDataPacket[];
    } catch {
      // last_fetched_at 查询失败（瞬时）不阻断新增同步
    }

    // 合并去重（文档主键是 notice.id；早前误用不存在的列会让 Map 只有一个 undefined 键，
    // 进而 Math.max(watermark, undefined) 得到 NaN，下一轮 `id > NaN` 直接报 SQL 错）
    const idOf = (r: RowDataPacket): number => Number(r.id);
    const rawMap = new Map<number, RowDataPacket>();
    for (const r of newRows as RowDataPacket[]) rawMap.set(idOf(r), r);
    for (const r of updatedRaw) rawMap.set(idOf(r), r);

    const allRaw = Array.from(rawMap.values()).sort((a, b) => idOf(a) - idOf(b));
    if (allRaw.length === 0) return { synced: 0, newWatermark: safeWatermark };

    // 权威值覆盖已删除（2026-12-03）：索引现在直接以 notice 为唯一事实源，
    // 不再需要「宽表行 + 主表权威值」两段拼装——旧实现要回查 bid_notices 的
    // is_featured / deadline_sec，正是因为宽表是派生快照、会滞后。

    // [F17] fullSync 进行中：此刻直写主索引的变更会被 swap 快照整体回滚，
    // 且水位推进后这些行不再被增量选中——变更永久丢失。
    // 与 syncNoticeIds 的守卫一致：暂存到 _pendingDuringFullSync，由 fullSync
    // 结束（swap 后）的 finally 统一补写；水位照常推进，避免 fullSync 期间
    // 每 5 秒重复拉取同一批行。
    if (_fullSyncRunning) {
      for (const r of allRaw) {
        const id = idOf(r);
        if (Number.isFinite(id) && id > 0) _pendingDuringFullSync.add(id);
      }
      const newWatermark = nextIncrementalWatermark(allRaw, safeWatermark);
      return { synced: 0, newWatermark };
    }

    const docs = allRaw.map((r) => buildSyncDocFromNotice(r));
    await Promise.all(client.index(INDEX_NAME).addDocumentsInBatches(docs, 500, { primaryKey: "id" }));
    // P1-24 安全修复：水位不可回退，取 Math.max 防止低 ID 更新导致周期性全量重灌
    const newWatermark = nextIncrementalWatermark(allRaw, safeWatermark);
    return { synced: docs.length, newWatermark };
  } catch (err) {
    console.error("[meilisearch] incrementalSync failed:", (err as Error).message);
    return { synced: 0, newWatermark: safeWatermark };
  }
}

/**
 * 按 ID 重新同步指定公告到 Meilisearch（2026-12-03 起事实源 = notice）
 * 内部分批处理，支持大批量 ID（如 is_active 刷新产生的数万条变更）
 *
 * ⚠ 入参当前仍是旧 `notice_pk`（宽表/主表/平台侧的既有口径），内部经 `notice_id_map`
 *   换成 `notice.id` 后再取行；业务模块全部迁到新 id 后，删掉这层映射。
 *
 * 索引残留清理（按 admission 判据，一次查询决定）：
 *   映射到的新 id 不满足准入（lifecycle≠1 / 不可见 / 稳定过期）→ 删文档；
 *   映射不到（从未进过新表，如新发布的平台 RFQ）→ 无文档可删，跳过。
 *   旧实现是「宽表缺行 + 主表四档判定」，两段拼装在新模型下已无必要。
 */
export async function syncNoticeIds(pool: Pool, ids: number[]): Promise<{ synced: number; deleted: number }> {
  const client = getClient();
  if (!client || ids.length === 0) return { synced: 0, deleted: 0 };
  if (!isHealthy() && !(await tryRecover())) return { synced: 0, deleted: 0 };

  // [P1-A] fullSync 进行中：此刻直写主索引的变更会被 swap 快照整体回滚，
  // 改为暂存到 _pendingDuringFullSync，fullSync 结束后由其 finally 统一补写。
  // 返回 synced=ids.length 计入已处理，避免上层级联判定失败并入重试队列造成重复补写。
  if (_fullSyncRunning) {
    for (const id of ids) {
      if (Number.isFinite(id) && id > 0) _pendingDuringFullSync.add(id);
    }
    return { synced: ids.length, deleted: 0 };
  }

  const INDEX_NAME = getIndexName();

  try {
    const SQL_BATCH_SIZE = 1000; // MySQL IN(...) 查询分批，避免占位符过多
    let totalSynced = 0;
    let totalDeleted = 0;

    for (let i = 0; i < ids.length; i += SQL_BATCH_SIZE) {
      const batch = ids.slice(i, i + SQL_BATCH_SIZE);
      const placeholders = batch.map(() => "?").join(",");

      // 入参可能是旧 `notice_pk` 或新 `notice.id`：两种都接受。
      // 旧 id 经 notice_id_map 换成 notice.id；新 id 直接按 notice.id 命中。
      const [mapRows] = await pool.query(
        `SELECT old_notice_pk AS pk, notice_id AS id
           FROM notice_id_map WHERE old_notice_pk IN (${placeholders})`,
        batch,
      );
      const idByPk = new Map<number, number>(
        (mapRows as RowDataPacket[]).map((r) => [Number(r.pk), Number(r.id)]),
      );
      const [directRows] = await pool.query(
        `SELECT id FROM notice WHERE id IN (${placeholders})`,
        batch,
      );
      const directIds = (directRows as RowDataPacket[]).map((r) => Number(r.id));
      const mappedIds = [...new Set([...idByPk.values(), ...directIds])];
      // 没有任何一条进过新表（例如新发布的平台 RFQ）：无文档可写，也无文档可删
      if (mappedIds.length === 0) continue;
      const mappedPh = mappedIds.map(() => "?").join(",");

      const [rows] = await pool.query(
        NOTICE_SYNC_SQL + ` WHERE n.id IN (${mappedPh}) ORDER BY n.id ASC`,
        mappedIds,
      );
      const rawRows = rows as RowDataPacket[];
      const admittedRows = rawRows.filter(
        (r) =>
          Number(r.lifecycle) === 1 &&
          Number(r.visibility) === 1 &&
          !isStablyExpired(r.deadline_at),
      );
      const docs = admittedRows.map((r) => buildSyncDocFromNotice(r));
      const admittedIdSet = new Set(admittedRows.map((r) => Number(r.id)));

      if (docs.length > 0) {
        await Promise.all(client.index(INDEX_NAME).addDocumentsInBatches(docs, 500, { primaryKey: "id" }));
        totalSynced += docs.length;
      }

      // ── 索引残留清理：映射到的 id 里没进 admitted 集合的文档一律删 ──
      // 三种情况都该删：已定标或撤回（lifecycle≠1）/ 稳定过期 / 不可见。
      const ghostBatchIds = mappedIds.filter((id) => !admittedIdSet.has(id));
      if (ghostBatchIds.length > 0) {
        await client.index(INDEX_NAME).deleteDocuments(ghostBatchIds);
        totalDeleted += ghostBatchIds.length;
        console.log(`[meilisearch] 索引残留清理: 删除 ${ghostBatchIds.length} 条已删除公告的索引文档`);
      }
    }

    return { synced: totalSynced, deleted: totalDeleted };
  } catch (err) {
    console.warn("[meilisearch] syncNoticeIds failed:", (err as Error).message);
    return { synced: 0, deleted: 0 };
  }
}

/**
 * 索引孤儿清理：删掉「notice 已不存在、索引仍留着」的文档。
 *
 * 为什么必须有：删除类变更（停采、平台撤下、硬删）靠 syncNoticeIds 级联删索引，
 * 而级联的重试队列是进程内 Map（重启即丢），Meili 不健康时也会整批跳过、
 * 只留一个 requestIndexRebuild 标记。于是「库里删了、索引还能搜到」会缓慢累积——
 * 2026-11 实测索引 560,972 条 vs 事实源 550,733 条，多出 10,239 条。
 *
 * 成本：N/1000 次索引分页 + N 个 id 的点查，55 万条约 1 分钟，
 * 故只在「索引条数明显多于事实源」时由全量对账触发（见 sync-scheduler），不做常驻。
 */
export async function pruneOrphanIndexDocs(
  pool: Pool,
  opts: { batchSize?: number; maxDeletes?: number } = {},
): Promise<{ scanned: number; deleted: number; orphans: number }> {
  const client = getClient();
  if (!client || !isHealthy()) return { scanned: 0, deleted: 0, orphans: 0 };

  const batchSize = opts.batchSize ?? 1000;
  const maxDeletes = opts.maxDeletes ?? 200_000;
  const index = client.index(getIndexName());

  const orphans: number[] = [];
  let scanned = 0;

  // 先全量枚举再统一删：边翻页边删会让 offset 前移，后半段被整段跳过。
  while (true) {
    const page = await index.getDocuments<{ id: number }>({
      limit: batchSize,
      offset: scanned,
      fields: ["id"],
    });
    const rows = (page.results ?? []) as Array<{ id: number }>;
    if (rows.length === 0) break;
    scanned += rows.length;

    const ids = rows.map((r) => Number(r.id)).filter((id) => Number.isFinite(id) && id > 0);
    if (ids.length > 0) {
      const ph = ids.map(() => "?").join(",");
      const [existing] = await pool.query(`SELECT id FROM notice WHERE id IN (${ph})`, ids);
      const live = new Set((existing as RowDataPacket[]).map((r) => Number(r.id)));
      for (const id of ids) if (!live.has(id)) orphans.push(id);
    }

    if (rows.length < batchSize) break;
  }

  let deleted = 0;
  for (let i = 0; i < orphans.length && deleted < maxDeletes; i += batchSize) {
    const batch = orphans.slice(i, i + batchSize);
    await index.deleteDocuments(batch);
    deleted += batch.length;
  }

  return { scanned, deleted, orphans: orphans.length };
}

/** 获取 MySQL 中公告总数（新主表 notice） */
export async function getMysqlActiveCount(pool: Pool): Promise<number> {
  try {
    const [rows] = await pool.query("SELECT COUNT(*) AS cnt FROM notice");
    return Number((rows as RowDataPacket[])[0]?.cnt || 0);
  } catch {
    return 0;
  }
}

/** 获取索引准入行数（事实源 = notice；与 fullSync 同一准入谓词，才具备可比性） */
export async function getWideTableCount(pool: Pool): Promise<number> {
  try {
    const [rows] = await pool.query(`SELECT COUNT(*) AS cnt FROM notice n WHERE ${NOTICE_SYNC_ADMISSION}`);
    return Number((rows as RowDataPacket[])[0]?.cnt || 0);
  } catch {
    return 0;
  }
}



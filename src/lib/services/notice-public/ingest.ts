/**
 * notice 主表 ingest —— 增量写入者（旧服务表 notice_public 已于 2026-12-03 退役）
 *
 * @module lib/services/notice-public/ingest
 * @description 2026-12-03 起**只写新主表** `notice` + 子表，
 *              `notice_public` 停止写入（读取侧已全部切到 notice）。
 *
 *                1. **ingest（本模块）**：原文 + 归一列（类型/国家/买家/金额/附件/联系人/截止元数据…）
 *                2. **翻译作业**：`title_cn`（标题中英互译，只写这一列）
 *                3. **商机抽取**：`description_cn` / `timeline` / `delivery_days_required` /
 *                   `contract_duration_days` / `incoterm` / `payment_terms` 及
 *                   `notice_requirement` 等新表
 *
 *              本模块复用 `build.ts` 的归一实现（`buildPublicRow`），但**只落 ingest 拥有的列**，
 *              upsert 时也只更新这些列，绝不覆盖翻译/抽取结果。同一列只有一个写入者。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  PUBLIC_ADMIT_SQL,
  PUBLIC_COLS,
  buildPublicRow,
  fetchPublicInputRows,
  loadPublicBuildContext,
  type PublicBuildContext,
} from "./build";
import {
  NOTICE_INSERT_COLS,
  NOTICE_UPDATE_COLS,
  codeLevel,
  noticeValues,
  parseJsonArray,
  toSimplifiedZh,
  watermarkPrefix,
  type PreparedNotice,
} from "./ingest-mapping";
import { isCommodityNodeKey } from "@/shared/constants/commodity-code";

/** 水位键：记录已处理到的最大 bid_notices.id（新行按 id 递增，前缀即已处理） */
const WATERMARK_KEY = "notice_ingest";

/**
 * 增量选行（秒级）：不再整表反连接。
 *
 * 三个条件取并集，全部走索引：
 *  - `id > 水位`：新抓取的行（主键范围扫描）；
 *  - `update_time` 近 lookback 秒：重新抓取导致的更新（idx_update_time）；
 *  - `create_time` 近 lookback 秒：源库回填的旧 id 行（idx_create_time）。
 *
 * 顺序按 id、带上限：截断时只处理前缀，水位推进到「已处理的最大 id」仍然安全。
 */
export async function selectIncrementalNoticeIds(
  pool: Pool,
  opts: { lookbackSec?: number; limit?: number } = {},
): Promise<number[]> {
  const lookback = opts.lookbackSec ?? 3600;
  const limit = opts.limit ?? 5000;
  const [wmRows] = await pool.query(
    `SELECT id_wm FROM sync_watermark WHERE table_name = ?`,
    [WATERMARK_KEY],
  );
  const idWm = Number((wmRows as RowDataPacket[])[0]?.id_wm ?? 0);
  const [rows] = await pool.query(
    `SELECT n.id FROM bid_notices n
      WHERE n.notice_id IS NOT NULL AND n.notice_id <> ''
        AND ${PUBLIC_ADMIT_SQL}
        AND (
             n.id > ?
          OR (n.update_time BETWEEN 946684800 AND 4102444800
              AND n.update_time > UNIX_TIMESTAMP() - ?)
          OR n.create_time > UNIX_TIMESTAMP() - ?
        )
      ORDER BY n.id LIMIT ?`,
    [idWm, lookback, lookback, limit],
  );
  return (rows as RowDataPacket[]).map((r) => Number(r.id));
}

/**
 * 按源抓取时间回补（不受 id 水位影响）。
 *
 * 用途：首次切换 notice 时水位被初始化到当时最大 id，导致水位之前、但
 * notice 里仍未入库的行永远不会被 selectIncrementalNoticeIds 选中。
 * 回补按 create_time + id 游标分页，全部走索引；ingest 本身幂等，可重跑。
 */
export async function selectNoticeIdsSince(
  pool: Pool,
  opts: { sinceSec: number; limit?: number; afterId?: number },
): Promise<number[]> {
  const limit = Math.min(5000, Math.max(1, opts.limit ?? 5000));
  const [rows] = await pool.query(
    `SELECT n.id FROM bid_notices n
      WHERE n.notice_id IS NOT NULL AND n.notice_id <> ''
        AND ${PUBLIC_ADMIT_SQL}
        AND n.create_time >= ?
        AND n.id > ?
      ORDER BY n.id LIMIT ?`,
    [opts.sinceSec, opts.afterId ?? 0, limit],
  );
  return (rows as RowDataPacket[]).map((r) => Number(r.id));
}

/** 写回水位：只前进不后退（多轮并发时取最大） */
export async function saveNoticeIdWatermark(pool: Pool, processedIds: readonly number[]): Promise<void> {
  if (processedIds.length === 0) return;
  const maxId = processedIds.reduce((m, id) => (id > m ? id : m), 0);
  if (maxId <= 0) return;
  await pool.query(
    `INSERT INTO sync_watermark (table_name, id_wm) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE id_wm = GREATEST(id_wm, VALUES(id_wm))`,
    [WATERMARK_KEY, maxId],
  );
}

/** 选行/回查批大小（只读，跨隧道开销可控） */
const BATCH = 500;

/**
 * 单条 INSERT 的行数。
 *
 * 目标库通常不在本机（本机 3309 是到云库的 SSH 隧道），服务端 `net_write_timeout=60s`，
 * 500 行 × 35 列的 `content_orig` 正文一旦压满连接、或与采集管道抢行锁，就会 60s 后掐连接，
 * 表现为 `ER_LOCK_WAIT_TIMEOUT` / `PROTOCOL_CONNECTION_LOST` 把整轮 ingest 打死。
 * 压到 100 行：单条语句体积与持锁时间都降到 1/5。
 */
const WRITE_BATCH = 100;
/** 瞬时错误原地重放次数（重放前同一批已写的行由 ON DUPLICATE 幂等兜住） */
const WRITE_RETRY = 1;
const WRITE_RETRY_DELAY_MS = 3000;

/** 可重放的错误码：锁等待/死锁，以及隧道抖动导致的连接级错误 */
const RETRYABLE_CODES = new Set([
  "ER_LOCK_WAIT_TIMEOUT",
  "ER_LOCK_DEADLOCK",
  "PROTOCOL_CONNECTION_LOST",
  "ER_NET_READ_ERROR",
  "ER_NET_WRITE_ERROR",
  "ER_CLIENT_INTERACTION_TIMEOUT",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);

function isRetryable(err: unknown): boolean {
  const e = err as { code?: string; errno?: number } | null;
  if (!e) return false;
  if (e.code && RETRYABLE_CODES.has(e.code)) return true;
  // mysql2 连接级致命错误：2006 server gone / 2013 lost during query
  return e.errno === 2006 || e.errno === 2013;
}

/**
 * 写一段 SQL，瞬时错误重放一次。
 *
 * 只记 `code` 与**截断后**的 message：mysql2 会把整条内联参数的 SQL 挂在 `err.sql` 上，
 * 一个 500 行 INSERT 能到几十万字符，原样 echo 会把终端/日志冲掉（2026-12-08/09/10 三次现场都是这样丢的堆栈）。
 */
async function writeChunk<T>(label: string, fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= WRITE_RETRY || !isRetryable(err)) throw err;
      const e = err as { code?: string; message?: string };
      console.warn(
        `[notice-ingest] ${label} 瞬时失败（${e.code ?? "?"}: ${String(e.message ?? "").slice(0, 160)}），` +
        `${WRITE_RETRY_DELAY_MS}ms 后重放`,
      );
      await new Promise((r) => setTimeout(r, WRITE_RETRY_DELAY_MS));
    }
  }
}

/**
 * 多行 VALUES 的占位符串。
 *
 * 刻意不用 mysql2 的 `VALUES ?` 简写：那会把整批值 format 成一条几十万字符的 SQL 字符串
 * （既撑连接，又让 `err.sql` 变成一坨无法阅读的 dump）。
 */
function rowPlaceholders(rows: number, cols: number): string {
  const one = `(${Array.from({ length: cols }, () => "?").join(",")})`;
  return Array.from({ length: rows }, () => one).join(",");
}

// ── notice 新主表写入（旧 notice_public 已停写） ──


let _platformIdCache: { map: Map<string, number>; at: number } | null = null;

/**
 * 通道/平台码 → `platform.id` 的唯一索引。
 *
 * 平台身份只来自采集通道（`platform.code` 或其登记别名 `platform.aliases` /
 * `notice_channel_platform.channel`）。
 * 不再用平台名/URL 域名推断——那两条是过渡期补丁，源库通道已全部能解析到平台。
 */
async function getPlatformIdMap(pool: Pool): Promise<Map<string, number>> {
  if (_platformIdCache && Date.now() - _platformIdCache.at < CTX_TTL_MS) {
    return _platformIdCache.map;
  }
  const [rows] = await pool.query(`SELECT id, code, short_name, name_zh, aliases FROM platform`);
  const map = new Map<string, number>();
  const put = (v: unknown, id: number) => {
    const k = String(v ?? "").trim().toUpperCase();
    if (k) map.set(k, id);
  };
  for (const r of rows as RowDataPacket[]) {
    const id = Number(r.id);
    put(r.code, id); put(r.short_name, id); put(r.name_zh, id);
    // 平台别名（换行分隔）：源库通道码与 code 写法不一致时靠它兜底
    for (const alias of String(r.aliases ?? "").split(/\r?\n/)) put(alias, id);
  }
  // 通道别名：platform.aliases（换行分隔）+ notice_channel_platform 登记表，
  // 与 platform.code 共用同一个 map（键统一大写），命中任一种即可。
  try {
    const [chanRows] = await pool.query(`SELECT channel, platform_id FROM notice_channel_platform`);
    for (const r of chanRows as RowDataPacket[]) put(r.channel, Number(r.platform_id));
  } catch { /* 表未建时忽略 */ }
  _platformIdCache = { map, at: Date.now() };
  return map;
}

/** 通道 → platform.id；查不到返回 0（调用方跳过该行并告警） */
function resolvePlatformId(map: Map<string, number>, channel?: string | null): number {
  if (!channel) return 0;
  return map.get(channel.trim().toUpperCase()) ?? 0;
}


async function insertNoticeChildrenBatch(
  pool: Pool,
  items: Array<{ id: number; byCol: Map<string, unknown> }>,
): Promise<void> {
  const docs: unknown[][] = [];
  const codes: unknown[][] = [];
  for (const { id, byCol } of items) {
    // 附件名与主表同口径：中文文本入库即转简体（JP/KR 跳过）
    const countryCode = String(byCol.get("country_code") ?? "");
    const parsed = parseJsonArray(byCol.get("attachments"));
    parsed.forEach((d, i) => {
      docs.push([
        id, i + 1, 1,
        toSimplifiedZh(String(d.name ?? d.title ?? d.label ?? `附件${i + 1}`), countryCode).slice(0, 500),
        String(d.url ?? d.link ?? "").slice(0, 1024) || null,
        d.type == null ? null : String(d.type).slice(0, 100),
        1,
      ]);
    });
    const path = String(byCol.get("backbone_path") ?? "").trim();
    for (const code of new Set(path.split(",").map((s) => s.trim()).filter(Boolean))) {
      // 只落合法 UGT 节点码（ADR-0006/0010 退役后品目面唯一码域）。
      // 旧码制残留（UNSPSC 8 位 / CPV `45310000-3` / eCl@ss `27.11.10.110_00001`）
      // 一旦写进挂载表就是域外码，会直接污染 Meili 的 item_codes 数组与行业墙筛选；
      // 数据侧历史存量由迁移 110 收口，这里挡住新增。
      if (!isCommodityNodeKey(code)) continue;
      // 新表 notice_ugt_label 目前只认 L1 标签（level=1）；旧 backbone_path 里的
      // L2–L5 深码不回填，将来由深码打标管道写入。旧路径导入的 L1 统一记 legacy 主标签。
      if (codeLevel(code) !== 1) continue;
      codes.push([id, code, 1, null, "legacy", 1]);
    }
  }
  // 子表也要幂等：uk_notice_seq / notice_ugt_label 的 (notice_id, code) 主键撞上时
  // （重放、或同批两条源行映到同一条 notice）不能把整批写死；附件按最新一次抓取覆盖，
  // 品目标签保留首次归属。
  for (let i = 0; i < docs.length; i += WRITE_BATCH) {
    const chunk = docs.slice(i, i + WRITE_BATCH);
    await pool.query(
      `INSERT INTO notice_doc (notice_id, seq, kind, name, source_url, mime, text_status)
       VALUES ${rowPlaceholders(chunk.length, 7)}
       ON DUPLICATE KEY UPDATE name = VALUES(name), source_url = VALUES(source_url), mime = VALUES(mime)`,
      chunk.flat(),
    );
  }
  for (let i = 0; i < codes.length; i += WRITE_BATCH) {
    const chunk = codes.slice(i, i + WRITE_BATCH);
    await pool.query(
      `INSERT IGNORE INTO notice_ugt_label (notice_id, code, level, confidence, method, is_primary)
       VALUES ${rowPlaceholders(chunk.length, 6)}`,
      chunk.flat(),
    );
  }
}

async function upsertNoticeRows(
  pool: Pool,
  prepared: PreparedNotice[],
  channels?: ReadonlyMap<number, string>,
): Promise<number[]> {
  if (prepared.length === 0) return [];
  const platformMap = await getPlatformIdMap(pool);

  interface Ready {
    oldId: number;
    values: Record<string, unknown>;
    byCol: Map<string, unknown>;
    key: string;
  }
  const ready: Ready[] = [];
  let skippedNoPlatform = 0;
  const skippedChannels = new Map<string, number>();
  for (const p of prepared) {
    const channel = channels?.get(p.oldId) ?? null;
    const platformId = resolvePlatformId(platformMap, channel);
    if (!(platformId > 0)) {
      skippedNoPlatform += 1;
      const label = channel || "(无通道)";
      skippedChannels.set(label, (skippedChannels.get(label) ?? 0) + 1);
      continue;
    }
    const values = noticeValues(p, platformId);
    const sourceId = String(values.source_notice_id ?? "");
    if (!sourceId) {
      skippedNoPlatform += 1;
      skippedChannels.set("(无编号)", (skippedChannels.get("(无编号)") ?? 0) + 1);
      continue;
    }
    ready.push({ oldId: p.oldId, values, byCol: p.byCol, key: `${platformId}|${sourceId}` });
  }

  // 存在性按唯一键 (platform_id, source_notice_id) 判断——不再依赖 notice_id_map
  const existingByKey = new Map<string, number>();
  for (let i = 0; i < ready.length; i += BATCH) {
    const chunk = ready.slice(i, i + BATCH);
    const [rows] = await pool.query(
      `SELECT id, platform_id, source_notice_id FROM notice
        WHERE (platform_id, source_notice_id) IN (${chunk.map(() => "(?,?)").join(",")})`,
      chunk.flatMap((r) => [r.values.platform_id, r.values.source_notice_id]),
    );
    for (const r of rows as RowDataPacket[]) {
      existingByKey.set(`${Number(r.platform_id)}|${String(r.source_notice_id)}`, Number(r.id));
    }
  }

  const existing: Array<{ id: number; values: Record<string, unknown> }> = [];
  const fresh: Array<{ oldId: number; values: Record<string, unknown>; byCol: Map<string, unknown> }> = [];

  for (const r of ready) {
    const id = existingByKey.get(r.key);
    if (id) existing.push({ id, values: r.values });
    else fresh.push({ oldId: r.oldId, values: r.values, byCol: r.byCol });
  }

  // 只更新 notice 里真实存在的行；映射存在但 notice 已不存在时不再 INSERT 造孤儿行
  const existingLive: typeof existing = [];
  if (existing.length > 0) {
    const [liveRows] = await pool.query(
      `SELECT id FROM notice WHERE id IN (${existing.map(() => "?").join(",")})`,
      existing.map((e) => e.id),
    );
    const live = new Set((liveRows as RowDataPacket[]).map((r) => Number(r.id)));
    existingLive.push(...existing.filter((e) => live.has(e.id)));
  }

  const noticeIds: number[] = [];

  // 已映射行：批量 INSERT ... ON DUPLICATE KEY UPDATE，把逐行 UPDATE 压成每 WRITE_BATCH 行一次
  // 中文派生列（title_zh/content_zh/buyer_name_zh）：新值为空时保留既有值——爬虫通常不带
  // 中文列，重抓不得把译文/译名（LLM 作业或原文派生）冲回 NULL；爬虫给出非空值时照常覆盖。
  const PRESERVE_WHEN_EMPTY = new Set(["title_zh", "content_zh", "buyer_name_zh"]);
  const UPDATE_COLS = [
    "`platform_id` = IF(VALUES(`platform_id`) > 0, VALUES(`platform_id`), `platform_id`)",
    ...NOTICE_UPDATE_COLS.map((c) =>
      PRESERVE_WHEN_EMPTY.has(c)
        ? `\`${c}\` = COALESCE(NULLIF(VALUES(\`${c}\`), ''), \`${c}\`)`
        : `\`${c}\` = VALUES(\`${c}\`)`,
    ),
  ];
  for (let i = 0; i < existingLive.length; i += WRITE_BATCH) {
    const chunk = existingLive.slice(i, i + WRITE_BATCH);
    // platform_id NOT NULL 且无默认值：即使走 ON DUPLICATE，INSERT 分支也必须显式带上
    const cols = ["id", "platform_id", ...NOTICE_UPDATE_COLS];
    const params = chunk.flatMap(({ id, values }) => [
      id,
      Number(values.platform_id) > 0 ? values.platform_id : 0,
      ...NOTICE_UPDATE_COLS.map((c) => values[c] ?? null),
    ]);
    await pool.query(
      `INSERT INTO notice (${cols.map((c) => `\`${c}\``).join(",")})
       VALUES ${rowPlaceholders(chunk.length, cols.length)}
       ON DUPLICATE KEY UPDATE ${UPDATE_COLS.join(", ")}`,
      params,
    );
    noticeIds.push(...chunk.map((r) => r.id));
  }

  // 未映射行：分段多行 INSERT，再按唯一键回查自增 id；最后批量写子表。
  // 同样带 ON DUPLICATE：同批里两条源行映到同一条 notice（源库重复抓取的 1634 行就是这种）
  // 或上一轮已部分写入时，退化为「更新原文列」，不再整批 ER_DUP_ENTRY 崩掉。
  // 翻译/抽取列（title_zh / content_zh / first_fetched_at…）不在 UPDATE 列表里，不会被覆盖。
  const INSERT_UPDATE_COLS = NOTICE_UPDATE_COLS
    .filter((c) => c !== "source_notice_id")
    .map((c) => `\`${c}\` = VALUES(\`${c}\`)`);
  const writableFresh = fresh.filter((f) => Number(f.values.platform_id) > 0);
  if (writableFresh.length > 0) {
    const cols = [...NOTICE_INSERT_COLS];
    // 插入分支的兜底自增 id（回查偶发查不到时用），按段记录
    const fallbackIds = new Map<number, number>();
    for (let i = 0; i < writableFresh.length; i += WRITE_BATCH) {
      const chunk = writableFresh.slice(i, i + WRITE_BATCH);
      const [res] = await pool.query(
        `INSERT INTO notice (${cols.map((c) => `\`${c}\``).join(", ")})
         VALUES ${rowPlaceholders(chunk.length, cols.length)}
         ON DUPLICATE KEY UPDATE ${INSERT_UPDATE_COLS.join(", ")}`,
        chunk.flatMap((f) => cols.map((c) => f.values[c] ?? null)),
      );
      const firstId = Number((res as { insertId?: number }).insertId ?? 0);
      if (firstId > 0) chunk.forEach((_, j) => fallbackIds.set(i + j, firstId + j));
    }

    // 按唯一键回查自增 id（同一 source_notice_id 可能出现在不同平台，不能用单列）
    const idByKey = new Map<string, number>();
    for (let i = 0; i < writableFresh.length; i += BATCH) {
      const chunk = writableFresh.slice(i, i + BATCH);
      const [rows] = await pool.query(
        `SELECT id, platform_id, source_notice_id FROM notice
          WHERE (platform_id, source_notice_id) IN (${chunk.map(() => "(?,?)").join(",")})`,
        chunk.flatMap((f) => [f.values.platform_id, f.values.source_notice_id]),
      );
      for (const r of rows as RowDataPacket[]) {
        idByKey.set(`${Number(r.platform_id)}|${String(r.source_notice_id)}`, Number(r.id));
      }
    }

    const resolved = writableFresh
      .map((f, i) => ({
        byCol: f.byCol,
        id: idByKey.get(`${f.values.platform_id}|${String(f.values.source_notice_id ?? "")}`)
          ?? fallbackIds.get(i) ?? 0,
      }))
      .filter((r) => r.id > 0);
    if (resolved.length > 0) {
      noticeIds.push(...resolved.map((r) => r.id));
      await insertNoticeChildrenBatch(
        pool,
        resolved.map((r) => ({ id: r.id, byCol: r.byCol })),
      );
    }
  }

  if (skippedNoPlatform > 0) {
    const detail = [...skippedChannels.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([ch, n]) => `${ch}=${n}`)
      .join(", ");
    console.warn(
      `[notice-ingest] ${skippedNoPlatform} 条解析不到平台，已跳过` +
      (detail ? `（${detail}）` : "") +
      `；待补 platform_code / notice_channel_platform`,
    );
  }

  return [...new Set(noticeIds)];
}

/**
 * 构建上下文缓存：国家别名快照 + 平台别名 + 买家实体索引（13 万实体）每次装载约 70s，
 * 30 秒一次的 ingest 若每轮都重载会把连接与 CPU 吃满。上下文是低频变更数据，缓存 10 分钟。
 */
const CTX_TTL_MS = 10 * 60 * 1000;
let _ctxCache: { ctx: PublicBuildContext; at: number } | null = null;

async function getBuildContext(pool: Pool): Promise<PublicBuildContext> {
  if (_ctxCache && Date.now() - _ctxCache.at < CTX_TTL_MS) return _ctxCache.ctx;
  const ctx = await loadPublicBuildContext(pool);
  _ctxCache = { ctx, at: Date.now() };
  return ctx;
}

async function deactivateNotices(pool: Pool, oldIds: number[]): Promise<number[]> {
  if (oldIds.length === 0) return [];
  // 不再经 notice_id_map：用源库公告号回查新主表（同一 source_notice_id 可能跨平台，全部停用）
  const [bidRows] = await pool.query(
    `SELECT notice_id FROM bid_notices WHERE id IN (${oldIds.map(() => "?").join(",")})`,
    oldIds,
  );
  const sourceIds = [...new Set(
    (bidRows as RowDataPacket[]).map((r) => String(r.notice_id ?? "")).filter(Boolean),
  )];
  if (sourceIds.length === 0) return [];
  // 只停用爬虫行（platform_id > 0）；平台行 platform_id=0，不参与按源公告号的批量停用
  const [rows] = await pool.query(
    `SELECT id FROM notice WHERE source_notice_id IN (${sourceIds.map(() => "?").join(",")}) AND platform_id > 0`,
    sourceIds,
  );
  const ids = [...new Set((rows as RowDataPacket[]).map((r) => Number(r.id)).filter((n) => n > 0))];
  if (ids.length === 0) return [];
  await pool.query(
    `UPDATE notice SET lifecycle = 0 WHERE id IN (${ids.map(() => "?").join(",")}) AND platform_id > 0`,
    ids,
  );
  return ids;
}

/**
 * 按 id 增量写入 notice（原文 + 归一列）。
 * - 只写 notice + 子表
 * - 不可准入/无编号的行：已存在的 notice 置 lifecycle=0
 */
export async function ingestNoticeIds(
  pool: Pool,
  ids: readonly number[],
  channels?: ReadonlyMap<number, string>,
): Promise<{
  written: number;
  deleted: number;
  writtenIds: number[];
  deletedIds: number[];
  noticeIds: number[];
  deletedNoticeIds: number[];
  /** 本轮落库失败的源行 id（下轮重试；水位不得越过其中最小值） */
  failedIds: number[];
  /** 可安全推进水位的 id 前缀（见 ingest-mapping.watermarkPrefix） */
  safeIds: number[];
}> {
  const clean = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (clean.length === 0) {
    return {
      written: 0, deleted: 0, writtenIds: [], deletedIds: [],
      noticeIds: [], deletedNoticeIds: [], failedIds: [], safeIds: [],
    };
  }
  // 2026-12-03 起只写 notice（服务表停写）；writtenIds 仅用于日志口径

  const ctx = await getBuildContext(pool);
  const writtenIds: number[] = [];
  const deletedIds: number[] = [];
  const noticeIds: number[] = [];
  const deletedNoticeIds: number[] = [];
  const failedIds: number[] = [];

  for (let i = 0; i < clean.length; i += BATCH) {
    const chunk = clean.slice(i, i + BATCH);
    const batch = await fetchPublicInputRows(pool, chunk);
    const prepared: PreparedNotice[] = [];
    const rejected: number[] = [];

    for (const r of batch.rows as RowDataPacket[]) {
      const built = buildPublicRow(r, ctx, batch);
      if (!built) {
        rejected.push(Number(r.id));
        continue;
      }
      const byCol = new Map<string, unknown>();
      PUBLIC_COLS.forEach((col, idx) => byCol.set(col, built[idx]));
      prepared.push({ oldId: Number(r.id), byCol });
    }

    // 单批失败只隔离本批：抛到顶层会整轮退出，选行水位不动、但下一轮还要从头再跑一遍；
    // 隔离后其余批次照常入库，水位停在失败批次之前，下一轮只补这一批。
    let chunkOk = true;
    if (prepared.length > 0) {
      try {
        noticeIds.push(...await writeChunk(
          `写入 id ${chunk[0]}~${chunk[chunk.length - 1]}`,
          () => upsertNoticeRows(pool, prepared, channels),
        ));
        writtenIds.push(...prepared.map((p) => p.oldId));
      } catch (err) {
        chunkOk = false;
        reportBatchFailure("写入", chunk, err);
      }
    }

    if (rejected.length > 0) {
      try {
        deletedIds.push(...rejected);
        deletedNoticeIds.push(...await writeChunk(
          `停用 id ${rejected[0]}~${rejected[rejected.length - 1]}`,
          () => deactivateNotices(pool, rejected),
        ));
      } catch (err) {
        chunkOk = false;
        reportBatchFailure("停用", chunk, err);
      }
    }

    if (!chunkOk) failedIds.push(...chunk);
  }

  return {
    written: writtenIds.length,
    deleted: deletedIds.length,
    writtenIds,
    deletedIds,
    noticeIds: [...new Set(noticeIds)],
    deletedNoticeIds: [...new Set(deletedNoticeIds)],
    failedIds: [...new Set(failedIds)],
    safeIds: watermarkPrefix(clean, failedIds),
  };
}

/** 批次级失败：只打错误码 + 截断消息，绝不回显 err.sql（那是几十万字符的整批行值） */
function reportBatchFailure(stage: string, chunk: readonly number[], err: unknown): void {
  const e = err as { code?: string; message?: string } | null;
  console.error(
    `[notice-ingest] ${stage}失败 id ${chunk[0]}~${chunk[chunk.length - 1]}（${chunk.length} 条）` +
    ` code=${e?.code ?? "?"}: ${String(e?.message ?? "").slice(0, 200)}`,
  );
}

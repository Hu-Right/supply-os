/**
 * 服务表 ingest —— 「派生表 → 主存储」后的增量写入者
 *
 * @module lib/services/notice-public/ingest
 * @description 2026-12-03 起**只写新主表** `notice` + 子表，
 *              `notice_public` 停止写入（读取侧已全部切到 notice）。
 *
 *                1. **ingest（本模块）**：原文 + 归一列（类型/国家/买家/金额/附件/联系人/截止元数据…）
 *                2. **翻译作业**：`title_cn`（标题中英互译，只写这一列）
 *                3. **商机抽取**：`description_cn` / `timeline` / `delivery_days_required` /
 *                   `contract_duration_days` / `incoterm` / `payment_terms` 及
 *                   `notice_items.specs`、`notice_requirement_items`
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

const BATCH = 500;

// ── notice 新主表写入（旧 notice_public 已停写） ──

const PROCUREMENT_TYPE: Record<string, number> = {
  ITB: 1, RESTRICTED: 2, RFQ: 3, RFP: 4, RFI: 5, EOI: 6, PQ: 7,
  COMPETITIVE: 8, DIRECT_CONTRACTING: 9, FRAMEWORK: 10, AUCTION: 11,
  DESIGN_CONTEST: 12, OTHER: 13,
};
const DEADLINE_STATE: Record<string, number> = {
  unknown: 0, known: 1, placeholder: 2, typo_suspect: 3,
};
const DEADLINE_TYPE: Record<string, number> = {
  unknown: 0, bid: 1, award: 2, info: 3, site_visit: 4,
};
const TIMEZONE_SOURCE: Record<string, number> = {
  explicit: 1, date: 2, assumed_utc: 3,
};
const REGISTRATION_LEVEL: Record<string, number> = {
  basic: 1, level1: 2, level2: 3, level3: 4, medium: 5, high: 6, standard: 7,
};

/**
 * 旧 `notice_type_code`（一列混装方式/阶段/品类）→ 新表三列。
 *
 * - `procurement_type`：采购方式（PROCUREMENT_TYPE）
 * - `notice_kind`：公告阶段（本表），只认阶段码；其余能识别为采购方式的落「招标公告」
 * - `procurement_category`：标的类别（下一张表）
 *
 * 为什么必须拆：`AWARD`/`CONTRACT_NOTICE` 是阶段不是方式，只看方式码会被压成「其他」；
 * 反过来 `SERVICES` 是品类，也不能当方式。三列语义正交，各填各的。
 */
const NOTICE_KIND: Record<string, number> = {
  PIN: 1, GPN: 1, EOI: 1,   // 预告 / 意向
  PQ: 3, QUAL_SYSTEM: 3,    // 资格预审
  AMENDMENT: 4,             // 变更
  AWARD: 5,                 // 结果
  CONTRACT_NOTICE: 6,       // 合同
};
const PROCUREMENT_CATEGORY: Record<string, number> = {
  SUPPLIES: 1, WORKS: 2, SERVICES: 3,
};

/** 旧码 → 公告阶段；阶段码直取，方式/品类码视为「招标公告」，「其他/空」保持未知 */
function noticeKindOf(typeCode: string): number {
  if (NOTICE_KIND[typeCode]) return NOTICE_KIND[typeCode];
  const isMethod = !!PROCUREMENT_TYPE[typeCode] && typeCode !== "OTHER";
  const isCategory = !!PROCUREMENT_CATEGORY[typeCode];
  return isMethod || isCategory ? 2 : 0;
}

function parseJsonArray(v: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(v)) return v as Array<Record<string, unknown>>;
  if (typeof v === "string" && v.trim()) {
    try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; }
  }
  return [];
}

function codeLevel(code: string): number {
  const digits = code.replace(/^UGT-/, "").replace(/\D/g, "");
  return Math.max(1, Math.ceil(digits.length / 2));
}

let _platformIdCache: { map: Map<string, number>; at: number } | null = null;

/**
 * 通道/平台码 → `platform.id` 的唯一索引。
 *
 * 平台身份只来自采集通道（`platform.code` 或其登记别名 `notice_channel_platform.channel`）。
 * 不再用平台名/URL 域名推断——那两条是过渡期补丁，源库通道已 199/199 覆盖。
 */
async function getPlatformIdMap(pool: Pool): Promise<Map<string, number>> {
  if (_platformIdCache && Date.now() - _platformIdCache.at < CTX_TTL_MS) {
    return _platformIdCache.map;
  }
  const [rows] = await pool.query(`SELECT id, code, short_name, name_zh FROM platform`);
  const map = new Map<string, number>();
  const put = (v: unknown, id: number) => {
    const k = String(v ?? "").trim().toUpperCase();
    if (k) map.set(k, id);
  };
  for (const r of rows as RowDataPacket[]) {
    const id = Number(r.id);
    put(r.code, id); put(r.short_name, id); put(r.name_zh, id);
  }
  // 通道别名：notice_channel_platform 是「通道码 → 平台」的登记表（含 16 个别名写法），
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

interface PreparedNotice {
  oldId: number;
  byCol: Map<string, unknown>;
}

const NOTICE_INSERT_COLS = [
  "source_notice_id", "source_url", "title_orig", "content_orig", "title_zh", "content_zh",
  "published_at", "published_precision", "deadline_at", "deadline_precision",
  "deadline_state", "deadline_type", "deadline_timezone", "timezone_source",
  "country_code", "country_codes", "buyer_id", "buyer_name_raw", "buyer_name_zh",
  "procurement_type", "procurement_category", "notice_kind", "platform_id",
  "amount_value", "amount_currency", "contacts", "industry_code",
  "registration_level", "is_opportunity", "lifecycle", "visibility", "entry_source",
  "first_fetched_at", "last_fetched_at",
] as const;

const NOTICE_UPDATE_COLS = [
  "source_notice_id", "source_url", "title_orig", "content_orig",
  "published_at", "deadline_at", "deadline_state", "deadline_type",
  "deadline_timezone", "timezone_source", "country_code", "country_codes",
  "buyer_id", "buyer_name_raw", "buyer_name_zh", "procurement_type",
  "procurement_category", "notice_kind",
  "amount_value", "amount_currency", "contacts", "industry_code",
  "registration_level", "is_opportunity", "lifecycle", "visibility",
  "last_fetched_at",
] as const;

function noticeValues(prepared: PreparedNotice, platformId: number): Record<string, unknown> {
  const c = prepared.byCol;
  const sourceNoticeId = String(c.get("notice_id") ?? "").trim().slice(0, 100);
  const sourceUrl = String(c.get("source_url") ?? "").trim().slice(0, 1024);
  const titleOrig = String(c.get("title") ?? "").trim().slice(0, 500);
  const updatedAt = Number(c.get("updated_at")) || Math.floor(Date.now() / 1000);
  const typeCode = String(c.get("notice_type_code") ?? "").trim().toUpperCase();
  return {
    source_notice_id: sourceNoticeId,
    source_url: sourceUrl,
    title_orig: titleOrig,
    content_orig: c.get("description") ?? null,
    title_zh: c.get("title_cn") ?? null,
    content_zh: c.get("description_cn") ?? null,
    published_at: c.get("published_ts") ?? null,
    published_precision: 0,
    deadline_at: c.get("deadline_ts") ?? null,
    deadline_precision: 0,
    deadline_state: DEADLINE_STATE[String(c.get("deadline_state") ?? "unknown")] ?? 0,
    deadline_type: DEADLINE_TYPE[String(c.get("deadline_type") ?? "unknown")] ?? 0,
    deadline_timezone: c.get("deadline_timezone") ?? null,
    timezone_source: TIMEZONE_SOURCE[String(c.get("timezone_source") ?? "")] ?? 0,
    country_code: c.get("country_code") ?? null,
    country_codes: c.get("country_codes") ?? null,
    buyer_id: c.get("buyer_id") ?? null,
    buyer_name_raw: c.get("buyer_name") ?? null,
    buyer_name_zh: c.get("buyer_name_cn") ?? null,
    procurement_type: PROCUREMENT_TYPE[typeCode] ?? 0,
    procurement_category: PROCUREMENT_CATEGORY[typeCode] ?? 0,
    notice_kind: noticeKindOf(typeCode),
    platform_id: platformId,
    amount_value: c.get("estimated_value") ?? null,
    amount_currency: c.get("currency_code") ?? null,
    contacts: c.get("contacts") ?? null,
    industry_code: c.get("industry") ?? null,
    registration_level: REGISTRATION_LEVEL[String(c.get("registration_level") ?? "")] ?? 0,
    is_opportunity: Number(c.get("is_opportunity") ?? 0) ? 1 : 0,
    lifecycle: 1,
    visibility: 1,
    entry_source: 1,
    first_fetched_at: updatedAt,
    last_fetched_at: updatedAt,
  };
}

async function insertNoticeChildrenBatch(
  pool: Pool,
  items: Array<{ id: number; byCol: Map<string, unknown> }>,
): Promise<void> {
  const docs: unknown[][] = [];
  const codes: unknown[][] = [];
  for (const { id, byCol } of items) {
    const parsed = parseJsonArray(byCol.get("attachments"));
    parsed.forEach((d, i) => {
      docs.push([
        id, i + 1, 1,
        String(d.name ?? d.title ?? d.label ?? `附件${i + 1}`).slice(0, 500),
        String(d.url ?? d.link ?? "").slice(0, 1024) || null,
        d.type == null ? null : String(d.type).slice(0, 100),
        1,
      ]);
    });
    const path = String(byCol.get("backbone_path") ?? "").trim();
    for (const code of new Set(path.split(",").map((s) => s.trim()).filter(Boolean))) {
      codes.push([id, code, codeLevel(code), 0, null]);
    }
  }
  if (docs.length > 0) {
    await pool.query(
      `INSERT INTO notice_doc (notice_id, seq, kind, name, source_url, mime, text_status) VALUES ?`,
      [docs],
    );
  }
  if (codes.length > 0) {
    await pool.query(
      `INSERT IGNORE INTO notice_item_code (notice_id, code, level, source, confidence) VALUES ?`,
      [codes],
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
  for (const p of prepared) {
    const platformId = resolvePlatformId(platformMap, channels?.get(p.oldId) ?? null);
    if (!(platformId > 0)) { skippedNoPlatform += 1; continue; }
    const values = noticeValues(p, platformId);
    const sourceId = String(values.source_notice_id ?? "");
    if (!sourceId) { skippedNoPlatform += 1; continue; }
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

  // 已映射行：批量 INSERT ... ON DUPLICATE KEY UPDATE，把逐行 UPDATE 压成每 500 行一次
  const UPDATE_COLS = [
    "`platform_id` = IF(VALUES(`platform_id`) > 0, VALUES(`platform_id`), `platform_id`)",
    ...NOTICE_UPDATE_COLS.map((c) => `\`${c}\` = VALUES(\`${c}\`)`),
  ];
  for (let i = 0; i < existingLive.length; i += BATCH) {
    const chunk = existingLive.slice(i, i + BATCH);
    // platform_id NOT NULL 且无默认值：即使走 ON DUPLICATE，INSERT 分支也必须显式带上
    const cols = ["id", "platform_id", ...NOTICE_UPDATE_COLS];
    const placeholders = chunk.map(() => `(${cols.map(() => "?").join(",")})`).join(",");
    const params = chunk.flatMap(({ id, values }) => [
      id,
      Number(values.platform_id) > 0 ? values.platform_id : 0,
      ...NOTICE_UPDATE_COLS.map((c) => values[c] ?? null),
    ]);
    await pool.query(
      `INSERT INTO notice (${cols.map((c) => `\`${c}\``).join(",")})
       VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE ${UPDATE_COLS.join(", ")}`,
      params,
    );
    noticeIds.push(...chunk.map((r) => r.id));
  }

  // 未映射行：一次多行 INSERT，再按唯一键回查自增 id；最后批量写子表
  const writableFresh = fresh.filter((f) => Number(f.values.platform_id) > 0);
  if (writableFresh.length > 0) {
    const cols = [...NOTICE_INSERT_COLS];
    const placeholders = writableFresh.map(() => `(${cols.map(() => "?").join(",")})`).join(",");
    const params = writableFresh.flatMap((f) => cols.map((c) => f.values[c] ?? null));
    const [res] = await pool.query(
      `INSERT INTO notice (${cols.map((c) => `\`${c}\``).join(", ")})
       VALUES ${placeholders}`,
      params,
    );
    const firstId = Number((res as { insertId?: number }).insertId ?? 0);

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

    const newIds = writableFresh.map((f, i) =>
      idByKey.get(`${f.values.platform_id}|${String(f.values.source_notice_id ?? "")}`) ??
      (firstId > 0 ? firstId + i : 0),
    );
    if (newIds.every((id) => id > 0)) {
      noticeIds.push(...newIds);
      await insertNoticeChildrenBatch(
        pool,
        writableFresh.map((f, i) => ({ id: newIds[i], byCol: f.byCol })),
      );
    }
  }

  if (skippedNoPlatform > 0) {
    console.warn(
      `[notice-ingest] ${skippedNoPlatform} 条解析不到平台，已跳过（待补 notice_channel_platform 通道登记）`,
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

/** 供运维/测试在别名或实体变更后强制刷新 */
export function invalidateIngestContext(): void {
  _ctxCache = null;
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
  const [rows] = await pool.query(
    `SELECT id FROM notice WHERE source_notice_id IN (${sourceIds.map(() => "?").join(",")})`,
    sourceIds,
  );
  const ids = [...new Set((rows as RowDataPacket[]).map((r) => Number(r.id)).filter((n) => n > 0))];
  if (ids.length === 0) return [];
  await pool.query(
    `UPDATE notice SET lifecycle = 0 WHERE id IN (${ids.map(() => "?").join(",")})`,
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
}> {
  const clean = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (clean.length === 0) {
    return { written: 0, deleted: 0, writtenIds: [], deletedIds: [], noticeIds: [], deletedNoticeIds: [] };
  }
  // 2026-12-03 起只写 notice（服务表停写）；writtenIds 仅用于日志口径

  const ctx = await getBuildContext(pool);
  const writtenIds: number[] = [];
  const deletedIds: number[] = [];
  const noticeIds: number[] = [];
  const deletedNoticeIds: number[] = [];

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
      writtenIds.push(Number(r.id));
      prepared.push({ oldId: Number(r.id), byCol });
    }

    noticeIds.push(...await upsertNoticeRows(pool, prepared, channels));

    if (rejected.length > 0) {
      deletedIds.push(...rejected);
      deletedNoticeIds.push(...await deactivateNotices(pool, rejected));
    }
  }

  return {
    written: writtenIds.length,
    deleted: deletedIds.length,
    writtenIds,
    deletedIds,
    noticeIds: [...new Set(noticeIds)],
    deletedNoticeIds: [...new Set(deletedNoticeIds)],
  };
}



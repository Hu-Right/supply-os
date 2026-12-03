/**
 * 服务表 ingest —— 「派生表 → 主存储」后的增量写入者
 *
 * @module lib/services/notice-public/ingest
 * @description 2026-12-03 过渡期：云上仍读 notice_public，因此本模块对同一批行
 *              **双写** notice_public 与 notice + notice_id_map；新 notice 同时补齐
 *              notice_doc / notice_item_code。待云上全部切到 notice 后，再删旧表写入。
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
  PUBLIC_COLS,
  buildPublicRow,
  fetchPublicInputRows,
  loadPublicBuildContext,
  type PublicBuildContext,
} from "./build";

/** 翻译/抽取拥有的列：ingest 不写、upsert 不更新 */
export const EXTRACT_OWNED_COLS = [
  // 翻译作业
  "title_cn", "title_en", "description_en",
  // 商机抽取（中文摘要 + 时间链 + 商业条款）
  "description_cn",
  "timeline",
  "delivery_days_required",
  "contract_duration_days",
  "incoterm",
  "payment_terms",
] as const;

/** ingest 拥有的列（除主键外），保持 PUBLIC_COLS 顺序 */
export const INGEST_OWNED_COLS = PUBLIC_COLS.filter(
  (c) => c !== "notice_pk" && !(EXTRACT_OWNED_COLS as readonly string[]).includes(c),
);

/** ingest 写入列（含主键），保持 PUBLIC_COLS 顺序 */
export const INGEST_WRITE_COLS = ["notice_pk", ...INGEST_OWNED_COLS];

/** upsert 只更新 ingest 拥有的列；抽取/翻译列不在 SET 里，因此不会被覆盖 */
export function buildIngestUpsertSql(rowCount: number): string {
  const cols = INGEST_WRITE_COLS.map((c) => `\`${c}\``).join(",");
  const rowPlaceholder = `(${INGEST_WRITE_COLS.map(() => "?").join(",")})`;
  const updates = INGEST_OWNED_COLS.map((c) => `\`${c}\`=VALUES(\`${c}\`)`).join(",");
  return `INSERT INTO notice_public (${cols})
     VALUES ${Array.from({ length: rowCount }, () => rowPlaceholder).join(",")}
     ON DUPLICATE KEY UPDATE ${updates}`;
}

const BATCH = 500;

// ── notice 新主表双写（云上仍在读 notice_public，过渡期两边都写） ──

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

let _platformIdCache: { map: Map<string, number>; hostMap: Map<string, number>; at: number } | null = null;
async function getPlatformIdMap(pool: Pool): Promise<{ map: Map<string, number>; hostMap: Map<string, number> }> {
  if (_platformIdCache && Date.now() - _platformIdCache.at < CTX_TTL_MS) {
    return { map: _platformIdCache.map, hostMap: _platformIdCache.hostMap };
  }
  const [rows] = await pool.query(
    `SELECT id, code, short_name, name_zh, base_url FROM platform`,
  );
  const map = new Map<string, number>();
  const hostMap = new Map<string, number>();
  const put = (v: unknown, id: number) => {
    const k = String(v ?? "").trim().toUpperCase();
    if (k) map.set(k, id);
  };
  for (const r of rows as RowDataPacket[]) {
    const id = Number(r.id);
    put(r.code, id); put(r.short_name, id); put(r.name_zh, id);
    try {
      const host = new URL(String(r.base_url ?? "")).hostname.toLowerCase().replace(/^www\./, "");
      if (host) hostMap.set(host, id);
    } catch { /* ignore */ }
  }
  _platformIdCache = { map, hostMap, at: Date.now() };
  return { map, hostMap };
}

function resolvePlatformId(
  platforms: { map: Map<string, number>; hostMap: Map<string, number> },
  name: string,
  sourceUrl: string,
): number {
  const byName = platforms.map.get(name.trim().toUpperCase());
  if (byName) return byName;
  try {
    const host = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, "");
    const exact = platforms.hostMap.get(host);
    if (exact) return exact;
    for (const [h, id] of platforms.hostMap) {
      if (host.endsWith(`.${h}`)) return id;
    }
  } catch { /* ignore */ }
  return 0;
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
  "procurement_type", "procurement_category", "platform_id",
  "amount_value", "amount_currency", "contacts", "industry_code",
  "registration_level", "is_opportunity", "lifecycle", "visibility", "entry_source",
  "first_fetched_at", "last_fetched_at",
] as const;

const NOTICE_UPDATE_COLS = [
  "source_notice_id", "source_url", "title_orig", "content_orig",
  "published_at", "deadline_at", "deadline_state", "deadline_type",
  "deadline_timezone", "timezone_source", "country_code", "country_codes",
  "buyer_id", "buyer_name_raw", "buyer_name_zh", "procurement_type",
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
    procurement_type: PROCUREMENT_TYPE[String(c.get("notice_type_code") ?? "").toUpperCase()] ?? 0,
    procurement_category: 0,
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

async function upsertNoticeChildren(
  pool: Pool,
  noticeId: number,
  byCol: Map<string, unknown>,
): Promise<void> {
  const [docCount] = await pool.query(
    `SELECT COUNT(*) AS n FROM notice_doc WHERE notice_id = ?`, [noticeId],
  );
  if (Number((docCount as RowDataPacket[])[0]?.n ?? 0) === 0) {
    const docs = parseJsonArray(byCol.get("attachments"));
    if (docs.length > 0) {
      const rows = docs.map((d, i) => [
        noticeId, i + 1, 1,
        String(d.name ?? d.title ?? d.label ?? `附件${i + 1}`).slice(0, 500),
        String(d.url ?? d.link ?? "").slice(0, 1024) || null,
        d.type == null ? null : String(d.type).slice(0, 100),
        1,
      ]);
      await pool.query(
        `INSERT INTO notice_doc (notice_id, seq, kind, name, source_url, mime, text_status) VALUES ?`,
        [rows],
      );
    }
  }

  const [codeCount] = await pool.query(
    `SELECT COUNT(*) AS n FROM notice_item_code WHERE notice_id = ?`, [noticeId],
  );
  if (Number((codeCount as RowDataPacket[])[0]?.n ?? 0) === 0) {
    const path = String(byCol.get("backbone_path") ?? "").trim();
    const codes = [...new Set(path.split(",").map((s) => s.trim()).filter(Boolean))];
    if (codes.length > 0) {
      const rows = codes.map((code) => [noticeId, code, codeLevel(code), 0, null]);
      await pool.query(
        `INSERT IGNORE INTO notice_item_code (notice_id, code, level, source, confidence) VALUES ?`,
        [rows],
      );
    }
  }
}

async function upsertNoticeRows(pool: Pool, prepared: PreparedNotice[]): Promise<number[]> {
  if (prepared.length === 0) return [];
  const platforms = await getPlatformIdMap(pool);
  const oldIds = prepared.map((p) => p.oldId);
  const [mapRows] = await pool.query(
    `SELECT old_notice_pk, notice_id FROM notice_id_map
      WHERE old_notice_pk IN (${oldIds.map(() => "?").join(",")})`,
    oldIds,
  );
  const mapped = new Map<number, number>();
  for (const r of mapRows as RowDataPacket[]) {
    mapped.set(Number(r.old_notice_pk), Number(r.notice_id));
  }

  const noticeIds: number[] = [];
  for (const p of prepared) {
    const platformName = String(p.byCol.get("platform_name") ?? "").trim();
    const platformId = resolvePlatformId(
      platforms,
      platformName,
      String(p.byCol.get("source_url") ?? ""),
    );
    const values = noticeValues(p, platformId);
    const existingId = mapped.get(p.oldId);

    if (existingId) {
      const cols: string[] = [...NOTICE_UPDATE_COLS];
      const params = cols.map((c) => values[c] ?? null);
      if (platformId > 0) { cols.push("platform_id"); params.push(platformId); }
      params.push(existingId);
      await pool.query(
        `UPDATE notice SET ${cols.map((c) => `\`${c}\` = ?`).join(", ")} WHERE id = ?`,
        params,
      );
      noticeIds.push(existingId);
      await upsertNoticeChildren(pool, existingId, p.byCol);
      continue;
    }

    const cols = [...NOTICE_INSERT_COLS];
    const params = cols.map((c) => values[c] ?? null);
    const [res] = await pool.query(
      `INSERT INTO notice (${cols.map((c) => `\`${c}\``).join(", ")})
       VALUES (${cols.map(() => "?").join(", ")})`,
      params,
    );
    const newId = Number((res as { insertId?: number }).insertId ?? 0);
    if (!newId) continue;
    await pool.query(
      `INSERT INTO notice_id_map (old_notice_pk, notice_id) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE notice_id = VALUES(notice_id)`,
      [p.oldId, newId],
    );
    noticeIds.push(newId);
    await upsertNoticeChildren(pool, newId, p.byCol);
  }
  return noticeIds;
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
  const [rows] = await pool.query(
    `SELECT notice_id FROM notice_id_map WHERE old_notice_pk IN (${oldIds.map(() => "?").join(",")})`,
    oldIds,
  );
  const ids = [...new Set((rows as RowDataPacket[]).map((r) => Number(r.notice_id)).filter((n) => n > 0))];
  if (ids.length === 0) return [];
  await pool.query(
    `UPDATE notice SET lifecycle = 0 WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  return ids;
}

/**
 * 按 id 增量写入服务表（原文 + 归一列）。
 * - 不可准入/无编号的行：若服务表已有行则删除（同 ghost 口径）；否则跳过
 * - 只更新 INGEST_OWNED_COLS，抽取/翻译列原样保留
 * - 过渡期同时双写 notice + notice_id_map，并返回新的 notice.id 供 Meili 同步
 */
export async function ingestNoticeIds(
  pool: Pool,
  ids: readonly number[],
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

  const ctx = await getBuildContext(pool);
  const writtenIds: number[] = [];
  const deletedIds: number[] = [];
  const noticeIds: number[] = [];
  const deletedNoticeIds: number[] = [];

  for (let i = 0; i < clean.length; i += BATCH) {
    const chunk = clean.slice(i, i + BATCH);
    const batch = await fetchPublicInputRows(pool, chunk);
    const rows: unknown[][] = [];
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
      rows.push([byCol.get("notice_pk"), ...INGEST_OWNED_COLS.map((col) => byCol.get(col) ?? null)]);
      prepared.push({ oldId: Number(r.id), byCol });
    }

    if (rows.length > 0) {
      await pool.query(buildIngestUpsertSql(rows.length), rows.flat());
      writtenIds.push(...rows.map((row) => Number(row[0])));
    }

    // 过渡期双写 notice；云上仍读 notice_public，两边都保留
    noticeIds.push(...await upsertNoticeRows(pool, prepared));

    if (rejected.length > 0) {
      const ph = rejected.map(() => "?").join(",");
      const [res] = await pool.query(
        `DELETE FROM notice_public WHERE notice_pk IN (${ph})`,
        rejected,
      );
      if (Number((res as { affectedRows?: number }).affectedRows ?? 0) > 0) {
        deletedIds.push(...rejected);
        deletedNoticeIds.push(...await deactivateNotices(pool, rejected));
      }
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



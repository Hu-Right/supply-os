/**
 * 服务表 ingest —— 「派生表 → 主存储」后的增量写入者
 *
 * @module lib/services/notice-public/ingest
 * @description 2026-11-30 架构切换：`notice_public` 不再由构建器整表生成，而是作为主存储，
 *              由三个写入者按列分工维护：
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

/**
 * 按 id 增量写入服务表（原文 + 归一列）。
 * - 不可准入/无编号的行：若服务表已有行则删除（同 ghost 口径）；否则跳过
 * - 只更新 INGEST_OWNED_COLS，抽取/翻译列原样保留
 */
export async function ingestNoticeIds(
  pool: Pool,
  ids: readonly number[],
): Promise<{ written: number; deleted: number; writtenIds: number[]; deletedIds: number[] }> {
  const clean = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (clean.length === 0) return { written: 0, deleted: 0, writtenIds: [], deletedIds: [] };

  const ctx = await getBuildContext(pool);
  const writtenIds: number[] = [];
  const deletedIds: number[] = [];

  for (let i = 0; i < clean.length; i += BATCH) {
    const chunk = clean.slice(i, i + BATCH);
    const batch = await fetchPublicInputRows(pool, chunk);
    const rows: unknown[][] = [];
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
    }

    if (rows.length > 0) {
      await pool.query(
        buildIngestUpsertSql(rows.length),
        rows.flat(),
      );
      writtenIds.push(...rows.map((row) => Number(row[0])));
    }

    if (rejected.length > 0) {
      const ph = rejected.map(() => "?").join(",");
      const [res] = await pool.query(
        `DELETE FROM notice_public WHERE notice_pk IN (${ph})`,
        rejected,
      );
      if (Number((res as { affectedRows?: number }).affectedRows ?? 0) > 0) deletedIds.push(...rejected);
    }
  }

  return { written: writtenIds.length, deleted: deletedIds.length, writtenIds, deletedIds };
}



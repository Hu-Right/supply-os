/**
 * 服务表 ingest CLI —— 把主表变更搬进服务表（主存储）
 *
 * @module scripts/tools/notice-ingest
 * @description 2026-12-03 起：只写 notice + 子表，不再写 notice_public。
 *              本脚本挑选「主表/商机/标题侧比服务表新」的公告，走 ingest 写入原文与归一列；
 *              抽取/翻译拥有的列不会被覆盖。新 notice 的 id 用于 Meili 同步。
 *
 *              用法：
 *                npx tsx scripts/tools/notice-ingest.ts                  # 应用（cron 模式）
 *                npx tsx scripts/tools/notice-ingest.ts --dry            # 只报数量，不写库
 *                npx tsx scripts/tools/notice-ingest.ts --limit=2000     # 单轮上限（默认 5000）
 *                npx tsx scripts/tools/notice-ingest.ts --since=2026-12-07
 *                  # 按源库 create_time 回补，不受 id 水位限制；可重复执行
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";

const DRY = process.argv.includes("--dry");
const LIMIT = Number((process.argv.find((a) => a.startsWith("--limit=")) ?? "").split("=")[1] || 5000);
const SINCE_ARG = (process.argv.find((a) => a.startsWith("--since=")) ?? "").split("=")[1];
const IDS_ARG = (process.argv.find((a) => a.startsWith("--ids=")) ?? "").split("=")[1];

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const { ingestNoticeIds, selectIncrementalNoticeIds, selectNoticeIdsSince, saveNoticeIdWatermark } =
  await import("../../src/lib/services/notice-public/ingest");
const { initMeilisearch, syncNoticeIds } = await import("../../src/lib/services/meilisearch/index");

const pool = mysql.createPool({
  host: process.env.DB_HOST ?? "127.0.0.1",
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME ?? "crm",
  charset: "utf8mb4",
  connectionLimit: 3,
  enableKeepAlive: true,
});

/**
 * 从源库取「采集通道」——平台身份的唯一源头。
 *
 * 云端 `bid_notices` 不带 `source_channel`（内网私有列，ADR-0012 不镜像），而新主表
 * `notice.platform_id` 是 NOT NULL。抓取行在源库与云端的 `id` 同口径（实测），
 * 所以按 id 直查源库即可拿到通道，再交给写侧用 `platform.code` 精确匹配，
 * 不再靠平台名/URL 域名去猜。
 *
 * 源库不可达时返回空 Map：写侧自动退回名字/域名兜底，不阻断同步。
 */
async function loadSourceChannels(noticeIds: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (noticeIds.length === 0) return map;
  const conn = await mysql.createConnection({
    host: process.env.SYNC_SOURCE_HOST ?? "192.168.1.14",
    port: Number(process.env.SYNC_SOURCE_PORT ?? 3306),
    user: process.env.SYNC_SOURCE_USER ?? "root",
    password: process.env.SYNC_SOURCE_PASSWORD ?? "123456",
    database: process.env.SYNC_SOURCE_DATABASE ?? process.env.DB_NAME ?? "crm",
    connectTimeout: 5000,
  });
  try {
    const table = `${process.env.SYNC_SOURCE_TABLE_PREFIX ?? ""}bid_notices`;
    for (let i = 0; i < noticeIds.length; i += 1000) {
      const chunk = noticeIds.slice(i, i + 1000);
      const [rows] = await conn.query(
        `SELECT id, source_channel FROM \`${table}\` WHERE id IN (${chunk.map(() => "?").join(",")})`,
        chunk,
      );
      for (const r of rows as Array<{ id: number; source_channel: string | null }>) {
        map.set(Number(r.id), String(r.source_channel ?? ""));
      }
    }
  } finally {
    await conn.end().catch(() => {});
  }
  return map;
}

async function syncIndex(noticeIds: number[], deletedNoticeIds: number[]): Promise<void> {
  if (process.env.MEILI_ENABLED === "off" || noticeIds.length + deletedNoticeIds.length === 0) return;
  try {
    initMeilisearch();
    const synced = await syncNoticeIds(pool, [...noticeIds, ...deletedNoticeIds]);
    console.log(`[notice-ingest] 索引同步 ${synced.synced} 条`);
  } catch (err) {
    console.warn("[notice-ingest] 索引同步失败（下轮对账兜底）:", (err as Error).message);
  }
}

async function ingestBatch(ids: number[]): Promise<number> {
  const t0 = Date.now();
  const channels = await loadSourceChannels(ids).catch((err: Error) => {
    console.warn(`[notice-ingest] 源库通道读取失败，退回名字/域名兜底: ${err.message}`);
    return new Map<number, string>();
  });
  console.log(`[notice-ingest] 源库通道命中 ${channels.size}/${ids.length}`);
  const result = await ingestNoticeIds(pool, ids, channels);
  console.log(
    `[notice-ingest] 写入 ${result.written} 条 · 撤下 ${result.deleted} 条 · 耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
  await syncIndex(result.noticeIds, result.deletedNoticeIds);
  return result.written;
}

/** `--since` 支持 YYYY-MM-DD（北京时间 00:00）或 Unix 秒 */
function parseSinceSec(raw: string): number {
  const n = Number(raw);
  if (Number.isFinite(n) && n > 1_000_000_000) return Math.floor(n);
  const text = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00+08:00` : raw;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) throw new Error(`无效的 --since=${raw}`);
  return Math.floor(ms / 1000);
}

if (IDS_ARG) {
  const ids = IDS_ARG.split(",").map((v) => Number(v.trim())).filter((v) => Number.isInteger(v) && v > 0);
  console.log(`[notice-ingest] 指定 ID ${ids.length} 条`);
  if (!DRY && ids.length > 0) await ingestBatch(ids);
  await pool.end();
  process.exit(0);
}

if (SINCE_ARG) {
  const sinceSec = parseSinceSec(SINCE_ARG);
  let afterId = 0;
  let total = 0;
  for (;;) {
    const ids = await selectNoticeIdsSince(pool, { sinceSec, limit: LIMIT, afterId });
    if (ids.length === 0) break;
    afterId = ids[ids.length - 1]!;
    total += ids.length;
    if (DRY) {
      console.log(`[notice-ingest] 回补范围命中 ${ids.length} 条（dry-run，累计 ${total}）`);
      continue;
    }
    await ingestBatch(ids);
  }
  console.log(`[notice-ingest] 回补完成：共 ${total} 条${DRY ? "（dry-run）" : ""}`);
  await pool.end();
  process.exit(0);
}

// 首次运行从 0 开始：不再把水位直接推到当前 MAX(id)，否则水位之前尚未入库的行会被永久跳过。
// 回补/历史量用 --since=YYYY-MM-DD 分批处理；日常增量仍按 id 水位推进。
await pool.query(
  `INSERT IGNORE INTO sync_watermark (table_name, id_wm) VALUES ('notice_ingest', 0)`,
);
const ids = await selectIncrementalNoticeIds(pool, { limit: LIMIT });
console.log(`[notice-ingest] 待写 ${ids.length} 条${DRY ? "（dry-run）" : ""}`);
if (ids.length === 0 || DRY) {
  await pool.end();
  process.exit(0);
}

const written = await ingestBatch(ids);
if (!DRY && written >= 0) await saveNoticeIdWatermark(pool, ids);
await pool.end();

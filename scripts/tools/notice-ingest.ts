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
 *
 *              失败口径（2026-12-10）：单批落库失败只隔离该批 —— 其余照常写、水位停在
 *              失败批次之前，失败 id 落 `scripts/tools/notice-ingest.failed-ids.txt`，下轮自动重试。
 *              顶层只打印 `code` + 截断 message：mysql2 的 `err.sql` 是整批内联行值，
 *              原样 echo 会冲掉真正的堆栈（历史三次现场都栽在这）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const DRY = process.argv.includes("--dry");
const LIMIT = Number((process.argv.find((a) => a.startsWith("--limit=")) ?? "").split("=")[1] || 5000);
const SINCE_ARG = (process.argv.find((a) => a.startsWith("--since=")) ?? "").split("=")[1];
const IDS_ARG = (process.argv.find((a) => a.startsWith("--ids=")) ?? "").split("=")[1];

/** 本轮落库失败的源行 id 清单（人工补跑 / 排障用） */
const FAILED_IDS_FILE = fileURLToPath(new URL("./notice-ingest.failed-ids.txt", import.meta.url));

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
  // 服务端 wait_timeout=1800（实测）：池里闲置过久的连接可能已被服务端单方面掐掉，
  // 取到就报「Can't add new command when connection is in closed state」，主动回收更省事
  idleTimeout: 10 * 60 * 1000,
  maxIdle: 2,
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
    // 兜底：历史同步中源库同 notice_id 有多行、云端唯一键撞行后保留了另一个 id
    // （本次 MONAQASAT 就有 203 条）。这些云端 id 在源库按 id 查不到，改按 notice_id 回查通道。
    const missing = noticeIds.filter((id) => !map.has(id));
    if (missing.length > 0) {
      const [bidRows] = await pool.query(
        `SELECT id, notice_id FROM bid_notices WHERE id IN (${missing.map(() => "?").join(",")})`,
        missing,
      );
      const cloudByNoticeId = new Map<string, number[]>();
      for (const r of bidRows as Array<{ id: number; notice_id: string | null }>) {
        const nid = String(r.notice_id ?? "");
        if (!nid) continue;
        const list = cloudByNoticeId.get(nid) ?? [];
        list.push(Number(r.id));
        cloudByNoticeId.set(nid, list);
      }
      const nids = [...cloudByNoticeId.keys()];
      for (let i = 0; i < nids.length; i += 1000) {
        const chunk = nids.slice(i, i + 1000);
        const [rows] = await conn.query(
          `SELECT notice_id, MAX(source_channel) sc FROM \`${table}\`
            WHERE notice_id IN (${chunk.map(() => "?").join(",")}) GROUP BY notice_id`,
          chunk,
        );
        for (const r of rows as Array<{ notice_id: string; sc: string | null }>) {
          for (const cloudId of cloudByNoticeId.get(String(r.notice_id)) ?? []) {
            map.set(cloudId, String(r.sc ?? ""));
          }
        }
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

type IngestResult = Awaited<ReturnType<typeof ingestNoticeIds>>;

async function ingestBatch(ids: number[], failed: number[]): Promise<IngestResult> {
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
  if (result.failedIds.length > 0) {
    failed.push(...result.failedIds);
    console.error(
      `[notice-ingest] ${result.failedIds.length} 条落库失败已隔离；` +
      `水位停在 ${result.safeIds.at(-1) ?? "未推进"}，这些 id 下一轮自动重试（详见 ${FAILED_IDS_FILE}）`,
    );
  }
  await syncIndex(result.noticeIds, result.deletedNoticeIds);
  return result;
}

/** 失败 id 落盘：一次覆盖写，避免每批都刷盘 */
function saveFailedIds(failed: number[]): void {
  const unique = [...new Set(failed)].sort((a, b) => a - b);
  if (unique.length === 0) return;
  writeFileSync(FAILED_IDS_FILE, `${unique.join("\n")}\n`);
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

async function main(): Promise<void> {
  const failed: number[] = [];

  if (IDS_ARG) {
    const ids = IDS_ARG.split(",").map((v) => Number(v.trim())).filter((v) => Number.isInteger(v) && v > 0);
    console.log(`[notice-ingest] 指定 ID ${ids.length} 条`);
    if (!DRY && ids.length > 0) await ingestBatch(ids, failed);
    saveFailedIds(failed);
    return;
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
      await ingestBatch(ids, failed);
    }
    console.log(`[notice-ingest] 回补完成：共 ${total} 条${DRY ? "（dry-run）" : ""}`);
    saveFailedIds(failed);
    return;
  }

  // 首次运行从 0 开始：不再把水位直接推到当前 MAX(id)，否则水位之前尚未入库的行会被永久跳过。
  // 回补/历史量用 --since=YYYY-MM-DD 分批处理；日常增量仍按 id 水位推进。
  await pool.query(
    `INSERT IGNORE INTO sync_watermark (table_name, id_wm) VALUES ('notice_ingest', 0)`,
  );
  const ids = await selectIncrementalNoticeIds(pool, { limit: LIMIT });
  console.log(`[notice-ingest] 待写 ${ids.length} 条${DRY ? "（dry-run）" : ""}`);
  if (ids.length === 0 || DRY) return;

  const result = await ingestBatch(ids, failed);
  saveFailedIds(failed);
  // 水位只推进到「全部成功的连续前缀」：失败的批次（含其之后的 id）留给下一轮，
  // saveNoticeIdWatermark 本身只前进不后退，重复写同一区间也无副作用。
  await saveNoticeIdWatermark(pool, result.safeIds);
}

try {
  await main();
  await pool.end().catch(() => {});
  process.exit(0);
} catch (err) {
  const e = err as { code?: string; message?: string } | null;
  console.error(`[notice-ingest] 致命错误 code=${e?.code ?? "?"}: ${String(e?.message ?? "").slice(0, 300)}`);
  await pool.end().catch(() => {});
  process.exit(1);
}

/**
 * 服务表 ingest CLI —— 把主表变更搬进服务表（主存储）
 *
 * @module scripts/tools/notice-ingest
 * @description 2026-12-03 过渡期：`notice_public` 与 `notice` 双写。
 *              本脚本挑选「主表/商机/标题侧比服务表新」的公告，走 ingest 写入原文与归一列；
 *              抽取/翻译拥有的列不会被覆盖。新 notice 的 id 用于 Meili 同步。
 *
 *              用法：
 *                npx tsx scripts/tools/notice-ingest.ts              # 应用（cron 模式）
 *                npx tsx scripts/tools/notice-ingest.ts --dry        # 只报数量，不写库
 *                npx tsx scripts/tools/notice-ingest.ts --limit=2000 # 单轮上限（默认 5000）
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";

const DRY = process.argv.includes("--dry");
const LIMIT = Number((process.argv.find((a) => a.startsWith("--limit=")) ?? "").split("=")[1] || 5000);

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const { selectChangedPublicIds } = await import("../../src/lib/services/notice-public/build");
const { ingestNoticeIds } = await import("../../src/lib/services/notice-public/ingest");
const { initMeilisearch, syncNoticeIds } = await import("../../src/lib/services/meilisearch/index");

const pool = mysql.createPool({
  host: process.env.DB_HOST ?? "127.0.0.1",
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME ?? "crm",
  charset: "utf8mb4",
  connectionLimit: 3,
  enableKeepAlive: true,
});

const ids = (await selectChangedPublicIds(pool)).slice(0, LIMIT);
console.log(`[notice-ingest] 待写 ${ids.length} 条${DRY ? "（dry-run）" : ""}`);
if (ids.length === 0 || DRY) {
  await pool.end();
  process.exit(0);
}

const t0 = Date.now();
const result = await ingestNoticeIds(pool, ids);
console.log(
  `[notice-ingest] 写入 ${result.written} 条 · 撤下 ${result.deleted} 条 · 耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`,
);

if (process.env.MEILI_ENABLED !== "off" && result.noticeIds.length + result.deletedNoticeIds.length > 0) {
  try {
    initMeilisearch();
    const synced = await syncNoticeIds(pool, [...result.noticeIds, ...result.deletedNoticeIds]);
    console.log(`[notice-ingest] 索引同步 ${synced.synced} 条`);
  } catch (err) {
    console.warn("[notice-ingest] 索引同步失败（下轮对账兜底）:", (err as Error).message);
  }
}

await pool.end();


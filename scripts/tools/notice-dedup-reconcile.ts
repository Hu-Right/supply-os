/**
 * 跨平台重复公告每日对账(去重增量收敛)
 *
 * 做什么:
 *   1) 新产生的跨平台同组 → 选举主行、标记从行(与 notice-dedup-backfill 同逻辑);
 *   2) 主行重选:主行已不活跃而组内从行仍活跃 → 主行让位(展示跟着生命周期走)。
 * 调度:每日一次(Windows 计划任务 / cron);幂等可重跑。
 * 说明:不需要触碰 Meili——从行文档保持可搜(多语言召回),折叠在搜索组装层。
 *
 * 用法:
 *   npx tsx --env-file=.env scripts/tools/notice-dedup-reconcile.ts            # DRY
 *   npx tsx --env-file=.env scripts/tools/notice-dedup-reconcile.ts --apply
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { applyMerges, electGroup, findOpenGroups, reElectRetiredPrimaries } from "../../src/lib/services/notice-v2/dedup";

const APPLY = process.argv.includes("--apply");

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  charset: "utf8mb4",
  connectionLimit: 2,
});

// 1) 主行重选(先行:避免把新从行挂到已失效的主行上)
if (APPLY) {
  const reElected = await reElectRetiredPrimaries(pool);
  console.log(`[dedup-reconcile] 主行重选: ${reElected} 行改指向活跃主行`);
} else {
  console.log("[dedup-reconcile] DRY(主行重选仅 --apply 执行)");
}

// 2) 新组收敛
const groups = await findOpenGroups(pool);
const updates: Array<[number, number]> = [];
for (const g of groups) {
  const r = electGroup(g);
  if (r) updates.push(...r.updates);
}
console.log(`[dedup-reconcile] 新候选组 ${groups.length} · 待标从行 ${updates.length}`);

if (APPLY && updates.length) {
  const n = await applyMerges(pool, updates);
  console.log(`[dedup-reconcile] 已标记 ${n} 行`);
} else if (!APPLY) {
  console.log("[dedup-reconcile] 加 --apply 写入。");
}

await pool.end();
process.exit(0);

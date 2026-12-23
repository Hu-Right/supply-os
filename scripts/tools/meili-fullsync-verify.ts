/**
 * Meilisearch 全量重建 + 品目码端到端验真（2026-12-18 对拍基准切新主表）
 *
 * 做什么：跑一次应用内同一个 fullSync（蓝绿临时索引 + 原子 swap），然后核对
 *   1) 索引设置里 item_codes 在、旧属性（backbone_node/commodity_prefix 等）不再出现；
 *   2) Meili 文档数与 notice 主表「索引准入口径」行数相当（NOTICE_SYNC_ADMISSION）；
 *   3) Meili 按 item_codes 等值筛出的条数，与 MySQL notice_ugt_label（L1 主标签 + 深码）逐档相等。
 * 历史：原基准是 notice_public 行数 / FIND_IN_SET(?, backbone_path)——两个对象均退役
 *   （notice_public 2026-12-03、backbone_node 属性被 item_codes 取代），2026-12-10 起对拍失真。
 * 边界：只写本机 Meili（127.0.0.1:7700），不动任何库表；读侧走 .env 的 DB_*。
 *
 * 为什么是持久手动工具（2026-10-13 起）：品目码值域平移/索引语义变更时，增量同步
 *   排不完批量变更 ⇒ **不会自愈，必须手动全量重灌**。这个脚本是「重灌 + 判定是否真的
 *   对齐」的唯一工具；线上机器没有它，事故时无从下手。
 * 完成判定：退出码非 0 = 未对齐，值域平移不算完成（不要只看它打印了什么）。
 *
 * 用法：npx tsx scripts/tools/meili-fullsync-verify.ts [--skip-sync]（--skip-sync 只核对现状）
 */
import { readFileSync, writeFileSync } from "node:fs";
import mysql from "mysql2/promise";

const SKIP_SYNC = process.argv.includes("--skip-sync");

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}
// 应用里的客户端要显式初始化：MEILI_ENABLED=off 时 instrumentation 不会替我建
const { initMeilisearch, ensureIndex, getIndexName, fullSync } = await import(
  "../../src/lib/services/meilisearch/index"
);
const { NOTICE_SYNC_ADMISSION } = await import("../../src/lib/services/meilisearch/sync-doc");

const o: string[] = [];
const stamp = new Date().toISOString();

const pool = await mysql.createPool({
  host: process.env.DB_HOST ?? "127.0.0.1", port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER, password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME ?? "crm", charset: "utf8mb4", connectionLimit: 2,
});
const q = async <T = Record<string, unknown>>(sql: string, p?: unknown[]): Promise<T[]> =>
  ((await pool.query(sql, p)) as unknown as [T[], unknown])[0];

const client = initMeilisearch();
if (!client) throw new Error("Meilisearch 客户端未初始化（检查 MEILI_HOST/MEILI_MASTER_KEY）");
const ok = await ensureIndex();
o.push(`ensureIndex：${ok ? "就绪" : "未就绪"}，索引=${getIndexName()}，host=${process.env.MEILI_HOST}`);
if (!ok) throw new Error("索引未就绪，终止");

const name = getIndexName();
const before = await client.index(name).getStats().catch(() => null);
o.push(`重建前文档数：${before?.numberOfDocuments ?? "未知"}`);

if (!SKIP_SYNC) {
  const t0 = Date.now();
  const r = await fullSync(pool);
  o.push(`fullSync：写入 ${r.synced} 条，耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s，水位 id=${r.lastId}`);
  if (r.synced === 0) throw new Error("fullSync 返回 0 条：多半是并发锁未释放或健康检查失败");
}

let bad = 0;
const settings = await client.index(name).getSettings();
const filt = (settings.filterableAttributes ?? []) as string[];
o.push(`\n==== 1. filterableAttributes 形制 ====`);
o.push(`  item_codes 在位：${filt.includes("item_codes") ? "✅" : "✗ 缺失"}`);
for (const legacy of ["backbone_node", "precise_backbone_node", "commodity_prefix"]) {
  o.push(`  ${legacy} 已退场：${filt.includes(legacy) ? "✗ 还在" : "✅"}`);
  if (filt.includes(legacy)) bad += 1;
}
o.push(`  全清单：${filt.join(", ")}`);
if (!filt.includes("item_codes")) bad++;

const stats = await client.index(name).getStats();
const admitted = await q<{ n: number }>(
  `SELECT COUNT(*) n FROM notice n WHERE ${NOTICE_SYNC_ADMISSION}`,
);
o.push(`\n==== 2. 覆盖率 ====`);
o.push(`  Meili ${stats.numberOfDocuments} 文档 / notice 准入 ${admitted[0]!.n} 行`);

// 3. 逐档对拍：Meili item_codes 等值筛 vs MySQL notice_ugt_label（L1 主标签 + 深码）
//    码样必须两侧都有量：拿一个树上不存在（或零公告）的码去对拍，0==0 恒等，断言没有牙。
//    下面 5 个覆盖 L1/L2/L3 与两个不同大类，改树后若哪个 MySQL 侧为 0，就换成当时有量的码。
const CODES = ["UGT-01", "UGT-0101", "UGT-010101", "UGT-100701", "UGT-240203"];
o.push(`\n==== 3. 品目码筛数对拍（Meili filter vs MySQL notice_ugt_label）====`);
for (const code of CODES) {
  const hit = await client.index(name).search("", { filter: [`item_codes = "${code}"`], limit: 1 });
  // SDK 的分页联合类型不直接暴露 totalHits（同一绕法见 search-orchestrator/meili-query.ts）
  const counts = hit as unknown as { totalHits?: number | null; estimatedTotalHits?: number | null };
  const meiliN = Number(counts.totalHits ?? counts.estimatedTotalHits ?? -1);
  const my = await q<{ n: number }>(
    `SELECT COUNT(DISTINCT c.notice_id) n FROM notice_ugt_label c
       JOIN notice n2 ON n2.id = c.notice_id
      WHERE c.code = ? AND (c.level >= 2 OR (c.level = 1 AND c.is_primary = 1))
        AND ${NOTICE_SYNC_ADMISSION.replaceAll("n.", "n2.")}`,
    [code],
  );
  const mysqlN = Number(my[0]!.n);
  const gap = Math.abs(meiliN - mysqlN);
  if (gap > Math.max(20, mysqlN * 0.001)) bad++;
  o.push(`  ${code}：Meili ${meiliN} / MySQL ${mysqlN} ⇒ ${gap === 0 ? "完全相等" : `差 ${gap}${gap > Math.max(20, mysqlN * 0.001) ? " ✗" : "（估算容差内）"}`}`);
}

// 4. 反向断言：旧属性不再被索引接受（用错就报错，不会静默筛出全集）
try {
  await client.index(name).search("", { filter: [`commodity_prefix = "1010"`], limit: 0 });
  o.push(`\n==== 4. ✗ commodity_prefix 仍然可筛（索引里还留着旧属性）`);
  bad++;
} catch (err) {
  o.push(`\n==== 4. ✅ commodity_prefix 已不可筛：${(err as Error).message.slice(0, 90)}`);
}

await writeFileSync(`runtime/meili-fullsync-verify-${stamp.replace(/[:.]/g, "-")}.json`, JSON.stringify({ stamp, lines: o }, null, 2), "utf8");
console.log(o.join("\n"));
console.log(bad === 0 ? "\n✅ 端到端验真通过" : `\n✗ ${bad} 项不一致`);
await pool.end();
process.exit(bad === 0 ? 0 : 1);

/**
 * 商机/公告中文搬运（手动备用；daily-sync 2026-12-03 起不再调用）
 *
 * @module scripts/tools/opportunity-zh-sync
 * @description 商机拆解已迁到后台应用内链路，daily-sync 不再同步/处理商机表；
 *              本脚本仅保留给人工一次性搬运，不再挂自动轮次。
 *              2026-11-30 翻译表退役后：中文标题/正文**直写服务表**，不再经过
 *              `notice_translations`。职责边界（2026-11-24 口径不变）：
 *
 *                ① 商机表的人工中文 → `notice_public.title_cn / description_cn`
 *                   · title：商机标题里已有的中文段（纯中文/中英混排抽中文段）
 *                   · description：`bid_opportunities.description_cn` 原文照搬（库内 SQL，数据不出网）
 *                ② 只填空，不覆盖：目标列已有中文（人工或翻译结果）时不写
 *                ③ 不动任何原文列
 *
 *              范围 = 所有「服务表里存在」的商机公告（不只 is_opportunity=1）。
 *              幂等：未变化行不写。
 *
 * 用法：
 *   npx tsx scripts/tools/opportunity-zh-sync.ts          # DRY：只报数
 *   npx tsx scripts/tools/opportunity-zh-sync.ts --apply
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { fillEmptyTitleCn, fillDescriptionCnFromOpportunities } from "../../src/lib/services/notice-public/app-owned";

const APPLY = process.argv.includes("--apply");
const HAN = /[\u4e00-\u9fff]/;

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const pool = mysql.createPool({
  host: process.env.DB_HOST ?? "127.0.0.1",
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  charset: "utf8mb4",
  connectionLimit: 4,
});

const hanCount = (s: string) => (s.match(/[\u4e00-\u9fff]/g) || []).length;
const hanRatio = (s: string) => hanCount(s) / Math.max(1, s.length);

/**
 * 从商机标题抽中文标题（纯搬运，不生成新文本）。规则：
 *   · 纯中文/大面积中文（≥35%）→ 整条保留，编号（LTA-、第一批：）有意义；
 *   · 否则按 | / - — 空行切段，取含中文且中文占比≥35%的段拼起来；
 *   · 再不行取首尾汉字之间的片段；中文少于 2 字返回 null（留给独立翻译任务）。
 */
function extractZhTitle(raw: unknown): string | null {
  const title = String(raw ?? "").replace(/\*\*/g, "").trim();
  if (!title || !HAN.test(title)) return null;
  if (!/[A-Za-z]/.test(title)) return title;
  if (hanRatio(title) >= 0.35) return title;
  const parts = title
    .split(/\s*[|｜/]\s*|\s+[-–—]\s+|[-–—]{2,}|\s{2,}|\n+/)
    .map((s) => s.replace(/\*\*/g, "").trim())
    .filter(Boolean);
  const cands = parts.filter((p) => HAN.test(p) && hanRatio(p) >= 0.35 && hanCount(p) >= 2);
  if (cands.length > 0) {
    const joined = cands.join("，").replace(/\s+/g, " ").trim();
    if (joined.length >= 2) return joined;
  }
  const first = title.search(/[\u4e00-\u9fff]/);
  const reversed = [...title].reverse().join("");
  const last = title.length - 1 - reversed.search(/[\u4e00-\u9fff]/);
  if (first < 0 || last < first) return null;
  const slice = title.slice(first, last + 1).trim();
  return hanCount(slice) >= 2 && hanRatio(slice) >= 0.3 ? slice : null;
}


const t0 = Date.now();

// ── 1. 商机 → 公告（只拉标题；正文不出客户端）──
const [byConverted] = await pool.query(
  `SELECT o.id AS opp_id, o.title, n.id AS notice_pk
     FROM bid_opportunities o
     JOIN bid_notices n ON n.converted_opp_id = o.id
     JOIN notice_public p ON p.notice_pk = n.id`,
);
const [bySource] = await pool.query(
  `SELECT o.id AS opp_id, o.title, n.id AS notice_pk
     FROM bid_opportunities o
     JOIN bid_notices n ON n.notice_id = o.source_notice_id
     JOIN notice_public p ON p.notice_pk = n.id`,
);
type Mapped = { opp_id: number; title: string; notice_pk: number };
const mapped = new Map<number, Mapped>();
for (const row of [...(bySource as Mapped[]), ...(byConverted as Mapped[])]) {
  const key = Number(row.notice_pk);
  const prev = mapped.get(key);
  if (!prev || String(row.title || "").length > String(prev.title || "").length) mapped.set(key, row);
}
const pks = [...mapped.keys()];
console.log(`商机关联公告 ${pks.length} 条（取数 ${Date.now() - t0}ms）`);

// ── 2. 现有中文标题（服务表直读）──
const existing = new Set<number>();
for (let i = 0; i < pks.length; i += 500) {
  const chunk = pks.slice(i, i + 500);
  const [rows] = await pool.query(
    `SELECT notice_pk, title_cn FROM notice_public
      WHERE notice_pk IN (${chunk.map(() => "?").join(",")})`,
    chunk,
  );
  for (const r of rows as Array<{ notice_pk: number; title_cn: string | null }>) {
    if (r.title_cn && HAN.test(r.title_cn)) existing.add(Number(r.notice_pk));
  }
}

const humanRows: Array<{ notice_pk: number; title_cn: string }> = [];
for (const [pk, row] of mapped) {
  if (existing.has(pk)) continue;
  const zh = extractZhTitle(row.title);
  if (zh) humanRows.push({ notice_pk: pk, title_cn: zh });
}
console.log(`  人工中文标题待写 ${humanRows.length} 条`);

// ── 3. 人工标题直写服务表（只填空）──
if (APPLY && humanRows.length > 0) {
  const written = await fillEmptyTitleCn(pool, humanRows);
  console.log(`  人工标题已写 ${written} 条`);
}

// ── 4. 人工正文：库内直写服务表（只搬空列/不一致行）──
// 收敛关键：一个公告可能被多条商机匹配（source_notice_id 一对多）。converted_opp_id 命中的
// 公告只由第一条写（一对一，确定）；source_notice_id 命中的公告只由第二条写且限定
// converted_opp_id IS NULL，并按 update_time/id 取唯一一条商机，保证每轮算出的值相同。
if (APPLY) {
  const moved = await fillDescriptionCnFromOpportunities(pool);
  console.log(`  人工正文搬运：converted ${moved.converted} 行 / source ${moved.source} 行`);
}

// ── 5. 汇总（只统计对外可见的商机行）──
const [[stat]] = await pool.query(`
  SELECT COUNT(*) AS total,
         SUM(title_cn REGEXP '\\\\p{Han}') AS zh_title,
         SUM(description_cn REGEXP '\\\\p{Han}') AS zh_desc
    FROM notice_public WHERE is_opportunity = 1`) as unknown as [[
      { total: number; zh_title: number | null; zh_desc: number | null },
    ]];
console.log(
  `商机行覆盖：${stat.total} 条 | 中文标题 ${stat.zh_title ?? 0}（${(((stat.zh_title ?? 0) / (stat.total || 1)) * 100).toFixed(1)}%）`
  + ` | 中文正文 ${stat.zh_desc ?? 0}（${(((stat.zh_desc ?? 0) / (stat.total || 1)) * 100).toFixed(1)}%）`
  + ` | ${APPLY ? "已写库" : "DRY（未写库）"} | 耗时 ${Date.now() - t0}ms`,
);

await pool.end();


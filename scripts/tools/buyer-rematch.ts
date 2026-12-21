/**
 * 买家未归一公告重新匹配（P1 上线后的存量回填）
 *
 * 用新的 entity-index（精确 + 宽松）重扫 notice 里 buyer_id 为空的公告：
 * 命中就写回 buyer_id / buyer_name_zh，并把 buyer_candidate 对应行标记 merged。
 *
 * 用法（走后台任务隧道 3309，避免占门户通道）：
 *   npx tsx scripts/tools/buyer-rematch.ts              # DRY：只统计能匹配多少
 *   npx tsx scripts/tools/buyer-rematch.ts --apply      # 真正写库
 *
 * 说明：买家中文名只存在 MySQL（列表/详情卡片直接读 notice），不影响 Meili 文档，
 * 因此不需要推索引。
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import mysql from "mysql2/promise";
import type { Pool, RowDataPacket } from "mysql2/promise";

const _require = createRequire(import.meta.url);
{
  // server-only 在 Next 之外不可加载；本脚本作为数据工具直接绕过
  const ro = _require.resolve("server-only");
  (_require as unknown as { cache: Record<string, unknown> }).cache[ro] = { id: ro, filename: ro, loaded: true, exports: {} };
}

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const APPLY = process.argv.includes("--apply");
const CHUNK = 500;

// 人工过目宽松命中后确认的错配（raw, country）——命中了语义无关的实体，宁可留空等重翻。
// 2026-12-21 审：Iller Bankasi（土耳其省份银行）误挂 #115787 捷克股份公司；
//               BG 国家社保局（НАЦИОНАЛЕН ОСИГУРИТЕЛЕН ИНСТИТУТ）误挂 #115622 马其顿研究院。
const EXCLUDE = new Set([
  `|Iller Bankasi A.S.`,
  `BG|НАЦИОНАЛЕН ОСИГУРИТЕЛЕН ИНСТИТУТ`,
]);

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 3,
  connectTimeout: 20_000,
});

const { loadBuyerEntityIndex, resolveBuyerEntityDetailed } = await import(
  "../../src/lib/services/buyer/entity-index"
);

const index = await loadBuyerEntityIndex(pool);
console.log(`[rematch] 实体索引：${index.stats.entities} 实体 / ${index.stats.aliasRows} 别名行`);

/** 待补公告：有原始名但没 buyer_id（只处理有效公告） */
const [rows] = await pool.query<RowDataPacket[]>(
  `SELECT id, buyer_name_raw, country_code
     FROM notice
    WHERE lifecycle = 1 AND (buyer_id IS NULL OR buyer_id = 0)
      AND buyer_name_raw IS NOT NULL AND TRIM(buyer_name_raw) <> ''`,
);
console.log(`[rematch] 待补公告 ${rows.length} 条`);

type Hit = { entityId: number; nameZh: string; matchedBy: "exact" | "loose"; raw: string; cc: string };
const hits: Hit[] = [];
const missRaw = new Set<string>();

for (const r of rows) {
  const raw = String(r.buyer_name_raw);
  const cc = String(r.country_code ?? "").trim().toUpperCase();
  if (EXCLUDE.has(`${cc}|${raw}`)) {
    missRaw.add(`${cc}|${raw}`);
    continue;
  }
  const res = resolveBuyerEntityDetailed(index, raw, cc);
  if (!res) {
    missRaw.add(`${cc}|${raw}`);
    continue;
  }
  hits.push({
    entityId: res.entity.buyerId,
    nameZh: res.entity.nameZh ?? "",
    matchedBy: res.matchedBy,
    raw,
    cc,
  });
}

const bySource = hits.reduce<Record<string, number>>((acc, h) => {
  acc[h.matchedBy] = (acc[h.matchedBy] ?? 0) + 1;
  return acc;
}, {});
console.log(
  `[rematch] 可命中 ${hits.length} 条（exact ${bySource.exact ?? 0} / loose ${bySource.loose ?? 0}），` +
    `仍不命中 ${rows.length - hits.length} 条 / ${missRaw.size} 个写法`,
);

const sample = hits.filter((h) => h.matchedBy === "loose").slice(0, 10);
if (sample.length) {
  console.log("[rematch] 宽松命中样例（请人工抽检）:");
  for (const s of sample) console.log(`  [${s.cc}] ${s.raw.slice(0, 50)} → #${s.entityId} ${s.nameZh}`);
}

if (!APPLY) {
  console.log("[rematch] DRY 模式，未写库。确认无误后加 --apply。");
  await pool.end();
  process.exit(0);
}

if (hits.length === 0) {
  await pool.end();
  process.exit(0);
}

// 集合式回填：临时表 + 两条 JOIN UPDATE。
// 逐组 UPDATE 在远端库上会被隧道往返放大成几十分钟（实测），必须一次成型。
const unique = new Map<string, Hit>();
for (const h of hits) unique.set(`${h.cc}|${h.raw}`, h);
const rowsToWrite = [...unique.values()];
console.log(`[rematch] 去重后待写 ${rowsToWrite.length} 个 (写法, 国家) 组合`);

await pool.query(`CREATE TEMPORARY TABLE tmp_buyer_rematch (
  raw_name varchar(500) NOT NULL,
  cc char(2) NOT NULL,
  buyer_id bigint unsigned NOT NULL,
  name_zh varchar(500) NULL,
  KEY ix_raw (raw_name(191), cc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);

for (let i = 0; i < rowsToWrite.length; i += CHUNK) {
  const chunk = rowsToWrite.slice(i, i + CHUNK);
  await pool.query(
    `INSERT INTO tmp_buyer_rematch (raw_name, cc, buyer_id, name_zh) VALUES ${chunk
      .map(() => "(?,?,?,?)")
      .join(",")}`,
    chunk.flatMap((h) => [h.raw, h.cc, h.entityId, h.nameZh]),
  );
}

const [res] = await pool.query(
  `UPDATE notice n
     JOIN tmp_buyer_rematch t
       ON n.buyer_name_raw = t.raw_name
      AND COALESCE(n.country_code, '') = t.cc
      SET n.buyer_id = t.buyer_id,
          n.buyer_name_zh = COALESCE(NULLIF(t.name_zh, ''), n.buyer_name_zh)
    WHERE n.lifecycle = 1 AND (n.buyer_id IS NULL OR n.buyer_id = 0)`,
);
const updated = Number((res as { affectedRows?: number }).affectedRows ?? 0);
console.log(`[rematch] 写库完成：更新 ${updated} 条公告`);

await pool.query(
  `UPDATE buyer_candidate c
     JOIN tmp_buyer_rematch t
       ON c.candidate_key = SHA2(CONCAT(COALESCE(c.country_code, ''), '|', t.raw_name), 256)
      SET c.status = 'merged', c.suggested_buyer_id = t.buyer_id`,
);
console.log("[rematch] 候选台账已标记 merged");

await pool.end();
process.exit(0);

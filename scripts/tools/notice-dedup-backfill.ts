/**
 * 跨平台重复公告主从回填(去重第一轮存量)
 *
 * 口径(2026-12-18 与用户确认):同国 + 同买方实体 + 同标题 + 跨平台 → 同一条标讯。
 * 每组按 `platform_dedup_rank → published_at 最早 → id 最小` 选举主行,
 * 其余行写 `merged_into_notice_id = 主行 id`(从行)。
 *
 * 设计约束:
 *   - 数据零删除:从行保留全部来源信息,主行详情页反查"多平台版本";
 *   - 召回不受影响:Meili 索引不动(从行文档保持可搜),折叠在搜索组装层做;
 *   - 未归一公告(buyer_id NULL)不参与(无实体锚点),归一率提升后自然纳入;
 *   - 可回滚:清空 merged_into_notice_id 即恢复原状。
 *
 * 用法:
 *   npx tsx --env-file=.env scripts/tools/notice-dedup-backfill.ts              # DRY
 *   npx tsx --env-file=.env scripts/tools/notice-dedup-backfill.ts --apply      # 写库
 *   可选 --limit=N 只处理前 N 组(调试)
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { platformDedupRank } from "../../src/lib/services/notice-v2/dedup-ranks";

const APPLY = process.argv.includes("--apply");
const LIMIT = Number((process.argv.find((a) => a.startsWith("--limit=")) ?? "").split("=")[1] || 0) || Infinity;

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

interface GroupRow {
  cc: string;
  bid: number;
  tk: string;
  members: string; // "id:platform_code:published" 逗号串
  cnt: number;
}

const [groups] = (await pool.query(
  `SELECT g.cc, g.bid, g.tk, g.cnt, g.members FROM (
      SELECT n.country_code AS cc, n.buyer_id AS bid, LOWER(TRIM(n.title_orig)) AS tk,
             COUNT(*) AS cnt,
             GROUP_CONCAT(
               CONCAT(n.id, ':', pl.code, ':', COALESCE(n.published_at, n.first_fetched_at, 0))
               ORDER BY n.id ASC
             ) AS members
        FROM notice n
        LEFT JOIN platform pl ON pl.id = n.platform_id
       WHERE n.lifecycle = 1 AND n.buyer_id IS NOT NULL
         AND n.country_code IS NOT NULL AND n.country_code <> ''
         AND n.title_orig <> ''
         AND n.merged_into_notice_id IS NULL
       GROUP BY n.country_code, n.buyer_id, LOWER(TRIM(n.title_orig))
       HAVING COUNT(DISTINCT n.platform_id) > 1
     ) g`,
)) as unknown as [GroupRow[], unknown];

const primaryIds: number[] = [];
const updates: Array<[number, number]> = [];

for (const g of groups) {
  if (updates.length >= LIMIT) break;
  const members = g.members.split(",").map((s) => {
    const [id, code, pub] = s.split(":");
    return { id: Number(id), rank: platformDedupRank(code), pub: Number(pub) };
  });
  // 选举:平台等级 → 发布最早 → id 最小
  members.sort((x, y) => x.rank - y.rank || x.pub - y.pub || x.id - y.id);
  const primary = members[0];
  primaryIds.push(primary.id);
  for (const m of members.slice(1)) {
    updates.push([primary.id, m.id]);
  }
}

console.log(
  `[dedup-backfill] 候选组 ${groups.length} · 主行 ${primaryIds.length} · 待标从行 ${updates.length}` +
    (APPLY ? "(APPLY)" : "(DRY)"),
);

if (APPLY && updates.length) {
  for (let i = 0; i < updates.length; i += 500) {
    const chunk = updates.slice(i, i + 500);
    const cases = chunk.map(() => "WHEN ? THEN ?").join(" ");
    const ids = chunk.map((u) => u[1]);
    await pool.query(
      `UPDATE notice SET merged_into_notice_id = CASE id ${cases} END
        WHERE id IN (${ids.map(() => "?").join(",")}) AND merged_into_notice_id IS NULL`,
      [...chunk.flatMap((u) => [u[1], u[0]]), ...ids],
    );
  }
  console.log(`[dedup-backfill] 已写库 ${updates.length} 行(从行标记)`);

  // 索引同步说明:Meili 文档不需要变(从行保持可搜,折叠在搜索组装层),
  // 但搜索折叠需要主行可反查——这里无需任何索引操作。
}

const sampleIds = primaryIds.slice(0, 3);
if (sampleIds.length) {
  const [samples] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT n.id, pl.code plat, LEFT(n.title_orig, 50) t, b.canonical_name buyer
       FROM notice n LEFT JOIN platform pl ON pl.id = n.platform_id
       LEFT JOIN buyer b ON b.buyer_id = n.buyer_id
      WHERE n.id IN (?)`,
    [sampleIds],
  );
  console.log("── 主行样本:");
  for (const s of samples) console.log(`  #${s.id} [${s.plat}] ${String(s.t)} | ${s.buyer}`);
}

await pool.end();
process.exit(0);

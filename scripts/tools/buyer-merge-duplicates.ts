/**
 * 买家实体重复合并（P0 数据卫生）
 *
 * 口径：同一 `country_code` + 同一 `canonical_name`（去空白/大写后逐字相同）却存在
 * 多条 active 实体 → 历史重复建档。合并到「别名最多、其次 buyer_id 最小」的存活实体：
 *   - buyer_alias.buyer_id 改指存活实体（撞 alias_key 的重复行删除）
 *   - notice.buyer_id 改指存活实体（分块 UPDATE）
 *   - 被合并实体 status='merged'、canonical_norm 置空（保留行，便于审计/回滚）
 *
 * 只处理「名字逐字相同」这一种确定性重复；相似但不同的名字不合并（归一是人工判读）。
 *
 * 用法：
 *   npx tsx scripts/tools/buyer-merge-duplicates.ts            # DRY：列组 + 影响行数
 *   npx tsx scripts/tools/buyer-merge-duplicates.ts --apply
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import type { Pool, RowDataPacket } from "mysql2/promise";

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const APPLY = process.argv.includes("--apply");

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 3,
  connectTimeout: 20_000,
});

const [groups] = await pool.query<RowDataPacket[]>(
  `SELECT country_code cc, UPPER(TRIM(canonical_name)) k,
          GROUP_CONCAT(buyer_id ORDER BY buyer_id) ids,
          COUNT(*) n
     FROM buyer
    WHERE status = 'active' AND canonical_name IS NOT NULL AND TRIM(canonical_name) <> ''
    GROUP BY country_code, UPPER(TRIM(canonical_name))
   HAVING COUNT(*) > 1
    ORDER BY n DESC, cc`,
);
console.log(`[merge] 同国同 canonical 重复组 ${groups.length} 组`);

type Plan = { survivor: number; dups: number[]; aliasMoved: number; notices: number };
const plans: Plan[] = [];
let totalNotices = 0;

for (const g of groups) {
  const ids = String(g.ids).split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (ids.length < 2) continue;
  // 存活实体：别名最多者优先，其次 buyer_id 最小
  const aliasCounts = new Map<number, number>();
  for (const id of ids) {
    const [[r]] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) n FROM buyer_alias WHERE buyer_id = ?`,
      [id],
    );
    aliasCounts.set(id, Number(r.n));
  }
  const survivor = [...ids].sort((a, b) => {
    const d = (aliasCounts.get(b) ?? 0) - (aliasCounts.get(a) ?? 0);
    return d !== 0 ? d : a - b;
  })[0]!;
  const dups = ids.filter((id) => id !== survivor);

  const [noticeCount] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) n FROM notice WHERE buyer_id IN (${dups.map(() => "?").join(",")})`,
    dups,
  );
  const notices = Number(noticeCount[0].n);
  totalNotices += notices;
  plans.push({ survivor, dups, aliasMoved: aliasesMoved(aliasCounts, dups), notices });
}

function aliasesMoved(counts: Map<number, number>, dups: number[]): number {
  return dups.reduce((s, id) => s + (counts.get(id) ?? 0), 0);
}

console.log(`[merge] 受影响公告 ${totalNotices} 条`);
for (const p of plans.slice(0, 10)) {
  console.log(`  survivor #${p.survivor} ← dups ${p.dups.join(",")} 别名 ${p.aliasMoved} 公告 ${p.notices}`);
}

if (!APPLY) {
  console.log("[merge] DRY 模式，未写库。确认后加 --apply。");
  await pool.end();
  process.exit(0);
}

let movedAliases = 0;
let movedNotices = 0;
for (const p of plans) {
  // ① 别名改指：存活实体已有同 alias_key 的重复行直接删，其余 UPDATE 改指
  for (const dup of p.dups) {
    const [dupAliases] = await pool.query<RowDataPacket[]>(
      `SELECT alias_key FROM buyer_alias WHERE buyer_id = ?`,
      [dup],
    );
    for (const a of dupAliases) {
      const [exists] = await pool.query<RowDataPacket[]>(
        `SELECT 1 FROM buyer_alias WHERE alias_key = ? AND buyer_id = ?`,
        [a.alias_key, p.survivor],
      );
      if (exists.length) {
        await pool.query(`DELETE FROM buyer_alias WHERE alias_key = ? AND buyer_id = ?`, [a.alias_key, dup]);
      } else {
        await pool.query(`UPDATE buyer_alias SET buyer_id = ? WHERE alias_key = ?`, [p.survivor, a.alias_key]);
        movedAliases += 1;
      }
    }
  }
  // ② 公告改指
  for (const dup of p.dups) {
    const [res] = await pool.query(
      `UPDATE notice SET buyer_id = ? WHERE buyer_id = ?`,
      [p.survivor, dup],
      );
    movedNotices += Number((res as { affectedRows?: number }).affectedRows ?? 0);
  }
  // ③ 停用重复实体（保留行；canonical_norm 置空避免唯一键挡住未来重建）
  await pool.query(
    `UPDATE buyer SET status = 'merged', canonical_norm = NULL, updated_at = NOW()
      WHERE buyer_id IN (${p.dups.map(() => "?").join(",")})`,
    p.dups,
  );
}

console.log(`[merge] 完成：合并 ${plans.length} 组，别名迁移 ${movedAliases}，公告迁移 ${movedNotices}`);
await pool.end();
process.exit(0);

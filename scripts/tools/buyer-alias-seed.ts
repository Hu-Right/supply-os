/**
 * 买家实体/别名种子（P0 数据卫生）
 *
 * 把「明确该归到哪个机构」的高频未归一写法固化成可复放的 TSV：
 *   国家码 ⇥ 原始写法 ⇥ 规范名 ⇥ 中文名
 *
 * 行为：
 *  - 按 (国家码, 规范名归一键) 找实体；没有则新建（中文名必填、必须纯中文）；
 *  - 原始写法登记为 buyer_alias（幂等：alias_key 已存在则跳过）；
 *  - 只补数据，不改 notice；跑完用 buyer-rematch.ts 回填。
 *
 * 用法：
 *   npx tsx scripts/tools/buyer-alias-seed.ts            # DRY
 *   npx tsx scripts/tools/buyer-alias-seed.ts --apply
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import mysql from "mysql2/promise";
import type { Pool, RowDataPacket } from "mysql2/promise";

const _require = createRequire(import.meta.url);
{
  const ro = _require.resolve("server-only");
  (_require as unknown as { cache: Record<string, unknown> }).cache[ro] = { id: ro, filename: ro, loaded: true, exports: {} };
}

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const APPLY = process.argv.includes("--apply");
const TSV = "scripts/tools/buyer-alias-seed.tsv";

const { normalizeBuyerKey, isPureChineseBuyerName } = await import("../../src/lib/services/buyer/normalize");

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 2,
  connectTimeout: 20_000,
});

type Seed = { cc: string; alias: string; canonical: string; nameZh: string };
const seeds: Seed[] = [];
let rejected = 0;
for (const line of readFileSync(TSV, "utf8").split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [cc = "", alias = "", canonical = "", nameZh = ""] = line.split("\t");
  const s: Seed = {
    cc: cc.trim().toUpperCase().slice(0, 2),
    alias: alias.trim(),
    canonical: canonical.trim(),
    nameZh: nameZh.trim(),
  };
  if (!s.cc || !s.alias || !s.canonical || !s.nameZh || !isPureChineseBuyerName(s.nameZh)) {
    rejected += 1;
    continue;
  }
  seeds.push(s);
}
console.log(`[seed] ${seeds.length} 条准入 · 拒收 ${rejected}（缺字段或中文名不纯）`);

let createdBuyers = 0;
let createdAliases = 0;
let existingAliases = 0;
const touchedBuyerIds = new Set<number>();

for (const s of seeds) {
  const canonicalNorm = normalizeBuyerKey(s.canonical);
  const [buyers] = await pool.query<RowDataPacket[]>(
    `SELECT buyer_id FROM buyer WHERE country_code = ? AND canonical_norm = ? AND status = 'active' LIMIT 1`,
    [s.cc, canonicalNorm],
  );
  let buyerId = buyers[0] ? Number(buyers[0].buyer_id) : 0;
  if (!buyerId) {
    const entityKey = sha(`v2|${s.cc}|${canonicalNorm}`);
    if (APPLY) {
      const [res] = await pool.query(
        `INSERT INTO buyer (entity_key, canonical_name, country_code, name_zh, canonical_norm, norm_version, status)
         VALUES (?, ?, ?, ?, ?, 2, 'active')
         ON DUPLICATE KEY UPDATE buyer_id = LAST_INSERT_ID(buyer_id)`,
        [entityKey, s.canonical, s.cc, s.nameZh, canonicalNorm],
      );
      buyerId = Number((res as { insertId?: number }).insertId ?? 0);
    }
    createdBuyers += 1;
    console.log(`  + 新建实体 [${s.cc}] ${s.canonical} → ${s.nameZh}`);
  }

  const aliasKey = sha(`${s.cc}|${s.alias}`);
  const [exists] = await pool.query<RowDataPacket[]>(
    `SELECT buyer_id FROM buyer_alias WHERE alias_key = ? LIMIT 1`,
    [aliasKey],
  );
  if (exists.length) {
    existingAliases += 1;
    continue;
  }
  if (APPLY && buyerId) {
    await pool.query(
      `INSERT INTO buyer_alias (alias_key, buyer_id, alias, country_code, source, norm_key, norm_version)
       VALUES (?, ?, ?, ?, 'seed', ?, 2)
       ON DUPLICATE KEY UPDATE buyer_id = VALUES(buyer_id)`,
      [aliasKey, buyerId, s.alias, s.cc, normalizeBuyerKey(s.alias)],
    );
  }
  createdAliases += 1;
  if (buyerId) touchedBuyerIds.add(buyerId);
}

console.log(
  `[seed] ${APPLY ? "已写入" : "DRY"}：新建实体 ${createdBuyers} · 新别名 ${createdAliases} · 已存在别名 ${existingAliases}`,
);
if (!APPLY) console.log("[seed] 加 --apply 写入；随后跑 buyer-rematch.ts 回填公告。");

await pool.end();
process.exit(0);

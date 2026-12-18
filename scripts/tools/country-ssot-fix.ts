/**
 * 国家 SSOT 数据修正（门禁 CS1/CS2 的修复工具）
 *
 * 背景：主表迁移后门禁改读 notice（经 source_notice_id 关联 bid_notices），
 *       暴露两类存量问题：
 *       CS1 少量写法没有被 country_aliases 收录（Algérie / Naoero …）；
 *       CS2 少量公告的 country_code/country_codes 与原始写法现算不一致
 *           （平台默认国家或历史脏写）。
 *
 * 行为：只补国家别名与修正这几类公告的归一列，不动业务字段。
 *
 * 用法：
 *   npx tsx scripts/tools/country-ssot-fix.ts            # DRY
 *   npx tsx scripts/tools/country-ssot-fix.ts --apply
 */
import { readFileSync } from "node:fs";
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

const { loadCountryAliasSnapshot } = await import("../../src/lib/services/country/alias-store");
const { resolveCountries, countryCodesOf } = await import("../../src/lib/services/country/resolve");

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 2,
  connectTimeout: 20_000,
});

const ACTIVE = "(n.deadline_sec = 0 OR n.deadline_sec >= UNIX_TIMESTAMP(NOW()))";

/** CS1：补国家别名（canonical 用标准英文名，name_i18n 给中英展示名） */
const ALIAS_SEED: Array<{ canonical: string; code: string; alias: string; zh: string; en: string }> = [
  { canonical: "Algeria", code: "DZ", alias: "Algérie", zh: "阿尔及利亚", en: "Algeria" },
  { canonical: "Anguilla", code: "AI", alias: "Anguilla", zh: "安圭拉", en: "Anguilla" },
  { canonical: "Curaçao", code: "CW", alias: "Curaçao", zh: "库拉索", en: "Curaçao" },
  // 世界银行写法（采集器 core.countries 的 to_iso2 测试钉住该变体）
  { canonical: "South Korea", code: "KR", alias: "Korea, Rep.", zh: "韩国", en: "South Korea" },
  { canonical: "Nauru", code: "NR", alias: "Naoero", zh: "瑙鲁", en: "Nauru" },
  { canonical: "Saint Barthélemy", code: "BL", alias: "Saint Barthélemy", zh: "圣巴泰勒米", en: "Saint Barthélemy" },
];

let aliasAdded = 0;
for (const a of ALIAS_SEED) {
  const [exists] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM country_aliases WHERE normalized_alias = UPPER(TRIM(?)) LIMIT 1`,
    [a.alias],
  );
  if (exists.length) continue;
  if (APPLY) {
    await pool.query(
      `INSERT INTO country_aliases (canonical, country_code, alias, kind, name_i18n, is_active, source_ref)
       VALUES (?, ?, ?, 'country', JSON_OBJECT('zh', ?, 'en', ?), 1, 'country-ssot-fix')`,
      [a.canonical, a.code, a.alias, a.zh, a.en],
    );
  }
  aliasAdded += 1;
  console.log(`  + 别名 ${a.alias} → ${a.code}`);
}

/** CS2：按原始写法重算 country_codes，修正漂移公告 */
const snap = await loadCountryAliasSnapshot(pool as never);
const [groups] = await pool.query<RowDataPacket[]>(
  `SELECT n.country AS raw, p.country_code AS cc, p.country_codes AS codes, COUNT(*) cnt
     FROM bid_notices n JOIN notice p ON p.source_notice_id = n.notice_id
    WHERE ${ACTIVE} AND n.country <> ''
    GROUP BY n.country, p.country_code, p.country_codes`,
);

let driftGroups = 0;
let fixedRows = 0;
for (const g of groups) {
  const raw = String(g.raw);
  const expected = countryCodesOf(resolveCountries(raw, snap));
  const stored = String(g.codes ?? "")
    .replace(/[[\]"'\s]/g, "")
    .split(",")
    .filter(Boolean);
  // 期望为空的漂移也要修：区域聚合别名（EU 27 / Asia / Latin America …）解析不出国家，
  // 存量里却躺着历史手工展开的国家列表——按 SSOT 口径应清空，而非保留这批手工值
  // （否则 CS2 永远红：门禁现算期望就是空集）。
  const same =
    expected.length === stored.length && expected.every((c) => stored.includes(c));
  if (expected.length === 0 ? stored.length === 0 : same) continue;
  driftGroups += 1;
  console.log(`  ~ [${raw}] 现码=${JSON.stringify(stored)} 期望=${JSON.stringify(expected)} × ${Number(g.cnt)} 条`);
  if (APPLY) {
    const [res] = expected.length
      ? await pool.query(
          `UPDATE notice p
             JOIN bid_notices n ON p.source_notice_id = n.notice_id
              SET p.country_code = ?, p.country_codes = CAST(? AS JSON)
            WHERE n.country = ? AND ${ACTIVE.replace(/n\./g, "n.")}`,
          [expected[0], JSON.stringify(expected), raw],
        )
      : await pool.query(
          `UPDATE notice p
             JOIN bid_notices n ON p.source_notice_id = n.notice_id
              SET p.country_code = NULL, p.country_codes = NULL
            WHERE n.country = ? AND ${ACTIVE.replace(/n\./g, "n.")}`,
          [raw],
        );
    fixedRows += Number((res as { affectedRows?: number }).affectedRows ?? 0);
  }
}

console.log(
  `[country-fix] ${APPLY ? "已执行" : "DRY"}：补别名 ${aliasAdded} · 漂移组 ${driftGroups} · 修正公告 ${fixedRows}`,
);
if (!APPLY) console.log("[country-fix] 加 --apply 写入。");

await pool.end();
process.exit(0);

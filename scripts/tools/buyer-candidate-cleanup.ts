/**
 * 买家候选队列清理（P0 数据卫生）
 *
 * 候选表是「人工判读台账」，但历史写入逻辑没有回溯清理，实测 top 全是
 * `Error 500 (Server Error)`、`.`、URL 这类爬虫噪声，真实机构被淹没。
 * 本脚本按确定性的噪声模式删除存量垃圾行（只删候选，不动公告/实体）。
 *
 * 用法：
 *   npx tsx scripts/tools/buyer-candidate-cleanup.ts            # DRY：只统计
 *   npx tsx scripts/tools/buyer-candidate-cleanup.ts --apply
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
  connectionLimit: 2,
  connectTimeout: 20_000,
});

/** 噪声模式：只收「确定性不是机构名」的形态（宁可少删，不误删真机构；与 buyer/name-quality 同口径） */
const NOISE_WHERE = `
  TRIM(raw_name) REGEXP '^Error[[:space:]]*[0-9]{3}'
  OR TRIM(raw_name) REGEXP '^(https?://|www\\.)'
  OR TRIM(raw_name) REGEXP '^[[:punct:][:space:]]+$'
  OR TRIM(raw_name) REGEXP '^[0-9[:space:][:punct:]]+$'
  OR TRIM(raw_name) IN ('.', '..', 'N/A', 'NA', 'NULL', 'UNKNOWN', 'TBD', '-', '--')
  OR UPPER(TRIM(raw_name)) IN
     ('OFFICE','DEPARTMENT','PROCUREMENT','TENDER','TENDERS','CONTRACT','CONTRACTS',
      'SUPPLY','SUPPLIES','PURCHASE','PURCHASING','ADMIN','ADMINISTRATION',
      'FINANCE','ACCOUNTS','STORES','STORE','WAREHOUSE','UNIT','SECTION',
      'DIVISION','BRANCH','HEADQUARTERS','HQ','COMMITTEE','BOARD','AUTHORITY','AGENCY',
      'DET','HO','NCR','CG','UP','NA','NIL')
  OR (TRIM(raw_name) REGEXP
      '(FLOOR|TOWER|PLOT|SECTOR|BLOCK|PINCODE)[[:space:]]*[-]?[[:space:]]*[A-Za-z]?[[:space:]]*[-]?[[:space:]]*[0-9]')
  OR (TRIM(raw_name) REGEXP
      '^[0-9]+(ST|ND|RD|TH)?[[:space:]]*(FLOOR|TOWER|PLOT|SECTOR|BLOCK|MARG|NAGAR|ROAD|STREET)')
`;

const [[countRow]] = await pool.query<RowDataPacket[]>(
  `SELECT COUNT(*) n FROM buyer_candidate WHERE ${NOISE_WHERE}`,
);
const noise = Number(countRow.n);
console.log(`[candidate-cleanup] 命中噪声候选 ${noise} 行`);

const [samples] = await pool.query<RowDataPacket[]>(
  `SELECT country_code cc, LEFT(raw_name, 50) raw, occurrence_count c
     FROM buyer_candidate WHERE ${NOISE_WHERE}
    ORDER BY occurrence_count DESC LIMIT 10`,
);
for (const s of samples) console.log(`  ${String(s.c).padStart(7)}  [${s.cc || "--"}] ${s.raw}`);

if (!APPLY) {
  console.log("[candidate-cleanup] DRY 模式，未删除。确认后加 --apply。");
  await pool.end();
  process.exit(0);
}

const [res] = await pool.query(`DELETE FROM buyer_candidate WHERE ${NOISE_WHERE}`);
console.log(`[candidate-cleanup] 已删除 ${Number((res as { affectedRows?: number }).affectedRows ?? 0)} 行`);

await pool.end();
process.exit(0);

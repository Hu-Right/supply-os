/**
 * 产业带名录种子（国家级产业集群口径）
 *
 * 把产业带名录与供应商归属固化成可复放的 TSV（幂等：已存在则跳过，只补不删）：
 *   名录：program ⇥ 集群名 ⇥ 省 ⇥ 市 ⇥ 批次 ⇥ 主导产业 ⇥ UGT-I 码（逗号分隔可空）
 *   归属：program ⇥ 集群名 ⇥ supplier_id
 *
 * 用法：
 *   npx tsx scripts/tools/industry-belt-seed.ts            # DRY 预览
 *   npx tsx scripts/tools/industry-belt-seed.ts --apply    # 写库
 *
 * 名录权威来源为工信部公布名单；本 TSV 内置条目仅为联调样例，
 * 完整名单（96 + 约400）由负责人提供后在此文件替换/追加。
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import type { Pool } from "mysql2/promise";

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const APPLY = process.argv.includes("--apply");
const BELT_TSV = "scripts/tools/industry-belt-seed.tsv";
const REL_TSV = "scripts/tools/industry-belt-rel-seed.tsv";

/** 名录体系：1/2 = 国家级两套，3/4 = 省级两套（与 repo BELT_PROGRAM_LEVEL 同一约定，5+ 预留） */
const PROGRAM_NAMES: Record<number, string> = {
  1: "国家先进制造业集群",
  2: "中小企业特色产业集群",
  3: "省级先进制造业集群",
  4: "省级中小企业特色产业集群",
};

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 2,
  connectTimeout: 20_000,
});

type BeltSeed = {
  program: number;
  name: string;
  province: string | null;
  city: string | null;
  batch: string | null;
  industrySummary: string | null;
  industryCodes: string[];
};

function readBelts(): BeltSeed[] {
  const out: BeltSeed[] = [];
  for (const line of readFileSync(BELT_TSV, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [program = "", name = "", province = "", city = "", batch = "", summary = "", codes = ""] = line.split("\t");
    const p = Number(program.trim());
    if (!Number.isInteger(p) || !(p in PROGRAM_NAMES)) throw new Error(`非法 program：${program}（${name}）`);
    const trimmed = name.trim();
    if (!trimmed) throw new Error("集群名不能为空");
    out.push({
      program: p,
      name: trimmed,
      province: province.trim() || null,
      city: city.trim() || null,
      batch: batch.trim() || null,
      industrySummary: summary.trim() || null,
      industryCodes: codes.split(/[,，]/).map((c) => c.trim()).filter(Boolean),
    });
  }
  return out;
}

type RelSeed = { program: number; name: string; supplierId: number };

function readRels(): RelSeed[] {
  const out: RelSeed[] = [];
  for (const line of readFileSync(REL_TSV, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [program = "", name = "", supplierId = ""] = line.split("\t");
    const p = Number(program.trim());
    const sid = Number(supplierId.trim());
    if (!Number.isInteger(p) || !(p in PROGRAM_NAMES)) throw new Error(`非法 program：${program}`);
    if (!Number.isInteger(sid) || sid <= 0) throw new Error(`非法 supplier_id：${supplierId}（${name}）`);
    out.push({ program: p, name: name.trim(), supplierId: sid });
  }
  return out;
}

async function main(): Promise<void> {
  const belts = readBelts();
  const rels = readRels();
  console.log(`名录 ${belts.length} 条，归属 ${rels.length} 条${APPLY ? "（APPLY）" : "（DRY，加 --apply 写库）"}`);

  let beltInserted = 0;
  let relInserted = 0;
  let skipped = 0;

  if (APPLY) {
    const [beltsExist] = await pool.query("SHOW TABLES LIKE 'industry_belt'");
    if ((beltsExist as unknown[]).length === 0) throw new Error("industry_belt 表不存在：先跑 npm run db:migrate");
  }

  for (const b of belts) {
    const values = [b.program, b.name, b.province, b.city, b.batch, b.industrySummary, JSON.stringify(b.industryCodes)];
    if (!APPLY) {
      console.log(`  [名录] ${PROGRAM_NAMES[b.program]} / ${b.name}（${b.province ?? ""}${b.city ?? ""}）码：${b.industryCodes.join(",") || "—"}`);
      continue;
    }
    const [res] = await pool.query(
      `INSERT IGNORE INTO industry_belt (program, name, province, city, batch, industry_summary, industry_codes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      values,
    );
    // @ts-expect-error mysql2 insert result
    if (Number(res.affectedRows ?? 0) > 0) beltInserted++;
    else skipped++;
  }

  // 归属先按 (program, name) 解析带 id；带不存在则报错让数据方先补名录
  const beltIdByName = new Map<string, number>();
  if (APPLY) {
    const [rows] = await pool.query("SELECT id, program, name FROM industry_belt");
    for (const r of rows as Array<{ id: number; program: number; name: string }>) {
      beltIdByName.set(`${r.program}\t${r.name}`, Number(r.id));
    }
  }
  for (const rel of rels) {
    if (!APPLY) {
      console.log(`  [归属] ${rel.name} ← supplier#${rel.supplierId}`);
      continue;
    }
    const beltId = beltIdByName.get(`${rel.program}\t${rel.name}`);
    if (!beltId) throw new Error(`名录中不存在：${rel.name}（program=${rel.program}），先补名录再挂归属`);
    const [res] = await pool.query(
      `INSERT IGNORE INTO supplier_belt_rel (supplier_id, belt_id, source) VALUES (?, ?, 'import')`,
      [rel.supplierId, beltId],
    );
    // @ts-expect-error mysql2 insert result
    if (Number(res.affectedRows ?? 0) > 0) relInserted++;
    else skipped++;
  }

  if (APPLY) {
    console.log(`完成：名录新增 ${beltInserted}，归属新增 ${relInserted}，跳过（已存在）${skipped}`);
  }
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

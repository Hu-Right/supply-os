/**
 * `description_en` 语义改造 · 存量清空（一次性数据清洗）
 *
 * @module scripts/tools/notice-public-description-en-reset
 * @description 2026-11-30：`description_en` 从「源站原文的英文译文 / 平台早期英文摘要」
 *              改为「中文平台整理（description_cn）的英文机器翻译」。
 *              旧值来源混杂、无法区分，因此整体清空，由门户按需翻译重建。
 *
 *              安全措施：默认 DRY；`--apply` 时**先 dump 到 JSONL 再清空**，
 *              备份文件落在 `temp/description-en-backup-<时间戳>.jsonl`。
 *
 *              写库走 `notice-public/build.clearDescriptionEn`（N1 红线：服务表写入者只有 build.ts）。
 *
 * 用法：
 *   npx tsx scripts/tools/notice-public-description-en-reset.ts            # DRY：只报行数
 *   npx tsx scripts/tools/notice-public-description-en-reset.ts --apply    # dump + 清空
 */
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { clearDescriptionEn } from "../../src/lib/services/notice-public/build";

const APPLY = process.argv.includes("--apply");
const DUMP_BATCH = 5000;

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const pool = mysql.createPool({
  host: process.env.DB_HOST ?? "127.0.0.1", port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  charset: "utf8mb4", connectionLimit: 3, enableKeepAlive: true,
});

const [[cnt]] = await pool.query<RowDataPacket[]>(
  `SELECT COUNT(*) AS n FROM notice_public WHERE description_en IS NOT NULL AND description_en <> ''`,
);
console.log(`[reset] 当前有 description_en 的行：${Number(cnt.n)}`);

if (!APPLY) {
  console.log("[reset] DRY：未写库（加 --apply 生效；会先 dump 再清空）");
  await pool.end();
  process.exit(0);
}

// ── ① 先 dump（可回滚的唯一凭据，务必确认落盘再清空）──
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const dir = join(process.cwd(), "temp");
mkdirSync(dir, { recursive: true });
const dumpPath = join(dir, `description-en-backup-${stamp}.jsonl`);
const out = createWriteStream(dumpPath, { encoding: "utf8" });
let dumped = 0;
let cursor = 0;
for (;;) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT notice_pk, title_en, description_en FROM notice_public
      WHERE notice_pk > ? AND description_en IS NOT NULL AND description_en <> ''
      ORDER BY notice_pk LIMIT ?`,
    [cursor, DUMP_BATCH],
  );
  const batch = rows as RowDataPacket[];
  if (batch.length === 0) break;
  for (const r of batch) out.write(`${JSON.stringify(r)}\n`);
  dumped += batch.length;
  cursor = Number(batch[batch.length - 1].notice_pk);
}
await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
console.log(`[reset] 已 dump ${dumped} 行 → ${dumpPath}`);

// ── ② 再清空 ──
const r = await clearDescriptionEn(pool);
console.log(`[reset] 已清空 ${r.cleared} 行（${r.batches} 批）`);

const [[after]] = await pool.query<RowDataPacket[]>(
  `SELECT COUNT(*) AS n FROM notice_public WHERE description_en IS NOT NULL AND description_en <> ''`,
);
console.log(`[reset] 现状：仍有 description_en 的行 ${Number(after.n)}`);
console.log("[reset] 提示：外文环境下「平台整理」将由门户按需翻译重新生成（使用用户自己的 API Key）");
await pool.end();

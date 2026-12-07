/**
 * 存量中文列繁转简（OpenCC t2s）—— title_zh / content_zh 原地修正，原文列不动。
 *
 * @module scripts/tools/backfill-zh-simplified
 * @description 语言检测把 CJK 判为 zh，繁体原文被当成「已是中文」跳过翻译，
 *              导致 title_zh 混入繁体、中文界面繁简不一。本脚本：
 *                1) title_zh 已是繁体的行 → 原地转简体；
 *                2) title_zh 为空、title_orig 是繁体的行 → 用 t2s(title_orig) 填 title_zh；
 *                3) content_zh 已是繁体的行 → 原地转简体；
 *                4) content_zh 为空、content_orig 是繁体（TW/HK/MO）→ 用 t2s 填 content_zh。
 *              日文/韩文（含假名/谚文）不处理；title_orig / content_orig 永不改写。
 *              更新按 500 行一批 CASE 合并（经 SSH 隧道逐行 UPDATE 太慢）。
 *
 * 用法：
 *   npx tsx --env-file=.env scripts/tools/backfill-zh-simplified.ts            # dry-run
 *   npx tsx --env-file=.env scripts/tools/backfill-zh-simplified.ts --apply    # 写库 + 同步检索
 *   可选 --limit=N 只处理前 N 条（调试）
 */
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { toSimplified, isConvertibleChinese } from "../../src/lib/utils/zh-convert";

const APPLY = process.argv.includes("--apply");
const LIMIT = Number((process.argv.find((a) => a.startsWith("--limit=")) ?? "").split("=")[1] || 0) || Infinity;
const BATCH = 500;

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const conn = await mysql.createConnection({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "crm",
  charset: "utf8mb4",
});

const stats = {
  titleZhConverted: 0,
  titleZhFilled: 0,
  contentZhConverted: 0,
  contentZhFilled: 0,
  skippedJpKr: 0,
};
const titleUpdates = new Map<number, string>();
const contentUpdates = new Map<number, string>();
const changedIds = new Set<number>();
const samples: Array<{ kind: string; id: number; before: string; after: string }> = [];

const JP_KR = new Set(["JP", "KR"]);
const isJpKr = (cc: unknown) => JP_KR.has(String(cc ?? "").toUpperCase());

function addSample(kind: string, id: number, before: string, after: string) {
  if (samples.length < 20) samples.push({ kind, id, before: before.slice(0, 70), after: after.slice(0, 70) });
}

async function loop(
  sql: string,
  pick: (r: Record<string, unknown>) => { kind: string; before: unknown; after: unknown } | null,
  onHit: (r: Record<string, unknown>, kind: string, before: string, after: string) => void,
) {
  let lastId = 0;
  let seen = 0;
  for (;;) {
    const [rows] = (await conn.query(sql, [lastId])) as unknown as [Array<Record<string, unknown>>, unknown];
    if (rows.length === 0) break;
    for (const r of rows) {
      seen += 1;
      if (seen > LIMIT) return;
      const hit = pick(r);
      if (!hit) continue;
      onHit(r, hit.kind, String(hit.before ?? ""), String(hit.after ?? ""));
    }
    lastId = Number(rows[rows.length - 1].id);
  }
}

// 1) title_zh 已是繁体（title_zh 是中文派生列，JP/KR 行也照转）
await loop(
  `SELECT id, country_code, title_zh FROM notice
    WHERE id > ? AND title_zh IS NOT NULL AND title_zh <> '' ORDER BY id LIMIT 5000`,
  (r) => {
    const before = String(r.title_zh ?? "");
    const after = toSimplified(before);
    if (after === before) return null;
    return { kind: "title_zh_convert", before, after };
  },
  (r, kind, before, after) => {
    stats.titleZhConverted += 1;
    const id = Number(r.id);
    titleUpdates.set(id, after);
    changedIds.add(id);
    addSample(kind, id, before, after);
  },
);

// 2) title_zh 为空、title_orig 是繁体
await loop(
  `SELECT id, country_code, title_orig FROM notice
    WHERE id > ? AND (title_zh IS NULL OR title_zh = '') AND title_orig REGEXP '[一-龥]' ORDER BY id LIMIT 5000`,
  (r) => {
    if (isJpKr(r.country_code)) { stats.skippedJpKr += 1; return null; }
    const before = String(r.title_orig ?? "");
    if (!isConvertibleChinese(before)) return null;
    const after = toSimplified(before);
    if (after === before) return null;
    return { kind: "title_zh_fill", before, after };
  },
  (r, kind, before, after) => {
    stats.titleZhFilled += 1;
    const id = Number(r.id);
    titleUpdates.set(id, after);
    changedIds.add(id);
    addSample(kind, id, before, after);
  },
);

// 3) content_zh 已是繁体（content_zh 是中文派生列，JP/KR 行也照转）
await loop(
  `SELECT id, country_code, content_zh FROM notice
    WHERE id > ? AND content_zh IS NOT NULL AND content_zh <> '' ORDER BY id LIMIT 5000`,
  (r) => {
    const before = String(r.content_zh ?? "");
    const after = toSimplified(before);
    if (after === before) return null;
    return { kind: "content_zh_convert", before, after };
  },
  (r, kind, before, after) => {
    stats.contentZhConverted += 1;
    const id = Number(r.id);
    contentUpdates.set(id, after);
    changedIds.add(id);
    addSample(kind, id, before, after);
  },
);

// 4) content_zh 为空、content_orig 是繁体（TW/HK/MO）
await loop(
  `SELECT id, country_code, content_orig FROM notice
    WHERE id > ? AND (content_zh IS NULL OR content_zh = '') AND content_orig REGEXP '[一-龥]'
      AND country_code IN ('TW','HK','MO') ORDER BY id LIMIT 5000`,
  (r) => {
    const before = String(r.content_orig ?? "");
    if (!isConvertibleChinese(before)) return null;
    const after = toSimplified(before);
    if (after === before) return null;
    return { kind: "content_zh_fill", before, after };
  },
  (r, kind, before, after) => {
    stats.contentZhFilled += 1;
    const id = Number(r.id);
    contentUpdates.set(id, after);
    changedIds.add(id);
    addSample(kind, id, before, after);
  },
);

async function flush(field: "title_zh" | "content_zh", map: Map<number, string>): Promise<void> {
  const entries = [...map.entries()];
  for (let i = 0; i < entries.length; i += BATCH) {
    const chunk = entries.slice(i, i + BATCH);
    const cases = chunk.map(() => "WHEN ? THEN ?").join(" ");
    const ids = chunk.map(([id]) => id);
    const params = [...chunk.flatMap(([id, value]) => [id, value]), ...ids];
    await conn.query(
      `UPDATE notice SET \`${field}\` = CASE id ${cases} END WHERE id IN (${ids.map(() => "?").join(",")})`,
      params,
    );
  }
  console.log(`[zh-backfill] ${field}: ${entries.length} 行`);
}

if (APPLY) {
  await flush("title_zh", titleUpdates);
  await flush("content_zh", contentUpdates);
}

// 同步检索索引（按批次）
if (APPLY && changedIds.size > 0) {
  try {
    const { syncNoticeIds } = await import("../../src/lib/services/meilisearch/index");
    const ids = [...changedIds];
    for (let i = 0; i < ids.length; i += 500) {
      await syncNoticeIds(conn as never, ids.slice(i, i + 500));
    }
    console.log(`[zh-backfill] 检索索引同步 ${ids.length} 条`);
  } catch (e) {
    console.warn(`[zh-backfill] 检索索引同步失败（不影响数据，可稍后重跑同步）: ${(e as Error).message}`);
  }
}

console.log(JSON.stringify({ apply: APPLY, ...stats, titleUpdates: titleUpdates.size, contentUpdates: contentUpdates.size, changedIds: changedIds.size, samples }, null, 2));
await conn.end();

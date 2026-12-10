/**
 * 公告中文列繁转简（数据质量修复 2026-12-10）—— 原列就地转换，不加列、不改显示层。
 *
 * @module scripts/tools/convert-notice-zh
 * @description 台/港/澳等中文原文公告以繁体采集，title_orig / content_orig /
 *              buyer_name_raw / buyer_name_zh 直接落了繁体，中文界面繁简不一。
 *              口径与入库侧一致（ingest-mapping.toSimplifiedZh）：含繁体的中文文本
 *              **就地**转为简体（OpenCC t2s，幂等）；JP/KR 行跳过（t2s 会改日/韩
 *              汉字字形）；非中文（含假名/谚文）不动。源站繁体原文可经 source_url
 *              重溯；--apply 落库前先把受影响行备份到 runtime/tmp/（JSONL，可回滚）。
 *
 *              覆盖 notice 主表文本列 + 关联子表（附件名/品目/要求/抽取摘要/
 *              时间点标签——当前实测多为空，一并扫清避免漏网）。
 *              apply 后自动对受影响 notice id 同步 Meilisearch。
 *
 * 用法：
 *   npx tsx --env-file=.env scripts/tools/convert-notice-zh.ts             # dry-run（默认，只统计不写）
 *   npx tsx --env-file=.env scripts/tools/convert-notice-zh.ts --apply     # 备份 → 写库 → 同步检索
 *   可选 --limit=N 每表只处理前 N 行（调试）
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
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

// ── 转换目标：表 + 文本列 + 关联（子表统一从 notice 取 country_code）──
interface Target {
  table: string;
  /** 子表 JOIN 片段；主表为 null（country_code 就是本行列） */
  join: string | null;
  cols: string[];
}

const TARGETS: Target[] = [
  { table: "notice", join: null, cols: ["title_orig", "content_orig", "title_zh", "content_zh", "buyer_name_raw", "buyer_name_zh"] },
  { table: "notice_doc", join: "JOIN notice n ON n.id = t.notice_id", cols: ["name"] },
  { table: "notice_item", join: "JOIN notice n ON n.active_extract_id = t.extract_id", cols: ["name_zh", "specs", "raw_text"] },
  { table: "notice_requirement", join: "JOIN notice n ON n.active_extract_id = t.extract_id", cols: ["title", "raw_text"] },
  { table: "notice_extract", join: "JOIN notice n ON n.active_extract_id = t.id", cols: ["summary_zh", "budget_raw"] },
  { table: "notice_time_point", join: "JOIN notice n ON n.id = t.notice_id", cols: ["label"] },
];

const JP_KR = new Set(["JP", "KR"]);
const KANA_HANGUL = /[\u3041-\u3096\u30a1-\u30fa\uac00-\ud7af]/;

/** 繁体 → 简体；非中文（不含汉字 / 含假名谚文）与 JP/KR 原样返回（与入库侧 toSimplifiedZh 同口径） */
function convertText(text: string, countryCode: string): string | null {
  if (!text || !isConvertibleChinese(text) || KANA_HANGUL.test(text)) return null;
  if (JP_KR.has(countryCode.trim().toUpperCase())) return null;
  const after = toSimplified(text);
  return after === text ? null : after;
}

const stats: Record<string, number> = {};
const changedNoticeIds = new Set<number>();
const samples: Array<{ target: string; id: number; col: string; before: string; after: string }> = [];
const backup: Array<{ table: string; id: number; col: string; before: string }> = [];

function addSample(target: string, id: number, col: string, before: string, after: string): void {
  if (samples.length < 20) {
    samples.push({ target, id, col, before: before.slice(0, 60), after: after.slice(0, 60) });
  }
}

for (const target of TARGETS) {
  const from = target.join ? `\`${target.table}\` t ${target.join}` : `\`${target.table}\` t`;
  const ccExpr = target.join ? `n.country_code` : `t.country_code`;
  const noticeIdExpr = target.join ? `n.id` : `t.id`;
  const jpKrFilter = `(${ccExpr} IS NULL OR ${ccExpr} NOT IN ('JP','KR'))`;
  const selectCols = target.cols.map((c) => `t.\`${c}\``).join(", ");
  const sql =
    `SELECT t.id AS tid, ${noticeIdExpr} AS nid, ${ccExpr} AS cc, ${selectCols}` +
    ` FROM ${from} WHERE t.id > ? AND ${jpKrFilter} ORDER BY t.id LIMIT 5000`;

  // 每列独立收集：col -> Map<id, after>
  const updates = new Map<string, Map<number, string>>();
  for (const col of target.cols) updates.set(col, new Map());

  let lastId = 0;
  let seen = 0;
  for (;;) {
    const [rows] = (await conn.query(sql, [lastId])) as unknown as [Array<Record<string, unknown>>, unknown];
    if (rows.length === 0) break;
    for (const r of rows) {
      seen += 1;
      if (seen > LIMIT) break;
      const tid = Number(r.tid);
      const nid = Number(r.nid);
      const cc = String(r.cc ?? "");
      for (const col of target.cols) {
        const raw = r[col];
        if (raw == null || typeof raw !== "string" || !raw) continue;
        const after = convertText(raw, cc);
        if (after == null) continue;
        updates.get(col)!.set(tid, after);
        changedNoticeIds.add(nid);
        stats[`${target.table}.${col}`] = (stats[`${target.table}.${col}`] ?? 0) + 1;
        addSample(`${target.table}.${col}`, tid, col, raw, after);
        backup.push({ table: target.table, id: tid, col, before: raw });
      }
    }
    lastId = Number(rows[rows.length - 1].tid);
    if (seen > LIMIT) break;
  }

  if (APPLY) {
    for (const [col, map] of updates) {
      const entries = [...map.entries()];
      for (let i = 0; i < entries.length; i += BATCH) {
        const chunk = entries.slice(i, i + BATCH);
        const cases = chunk.map(() => "WHEN ? THEN ?").join(" ");
        const ids = chunk.map(([id]) => id);
        const params = [...chunk.flatMap(([id, value]) => [id, value]), ...ids];
        await conn.query(
          `UPDATE \`${target.table}\` SET \`${col}\` = CASE id ${cases} END WHERE id IN (${ids.map(() => "?").join(",")})`,
          params,
        );
      }
      if (entries.length > 0) console.log(`[convert-zh] ${target.table}.${col}: ${entries.length} 行`);
    }
  } else {
    for (const [col, map] of updates) {
      if (map.size > 0) console.log(`[convert-zh][dry] ${target.table}.${col}: ${map.size} 行待转`);
    }
  }
}

// apply 前备份受影响行（JSONL，可按 table+id+col 回滚）
if (APPLY && backup.length > 0) {
  const dir = fileURLToPath(new URL("../../runtime/tmp", import.meta.url));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `convert-notice-zh-backup-${Date.now()}.jsonl`);
  writeFileSync(file, backup.map((b) => JSON.stringify(b)).join("\n"), "utf8");
  console.log(`[convert-zh] 备份 ${backup.length} 条原值 → ${file}`);
}

// 同步检索索引（只刷受影响的 notice id）
if (APPLY && changedNoticeIds.size > 0) {
  try {
    const { syncNoticeIds } = await import("../../src/lib/services/meilisearch/index");
    const ids = [...changedNoticeIds];
    for (let i = 0; i < ids.length; i += 500) {
      await syncNoticeIds(conn as never, ids.slice(i, i + 500));
    }
    console.log(`[convert-zh] 检索索引同步 ${ids.length} 条`);
  } catch (e) {
    console.warn(`[convert-zh] 检索索引同步失败（不影响数据，可重跑同步）: ${(e as Error).message}`);
  }
}

console.log(JSON.stringify({ apply: APPLY, ...stats, changedNotices: changedNoticeIds.size, samples }, null, 2));
await conn.end();

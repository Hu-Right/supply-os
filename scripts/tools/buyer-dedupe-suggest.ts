/**
 * 买家判重建议（P2）：未归一写法 ↔ 现有实体，LLM 判定是否同一机构
 *
 * 流程：
 *   ① 取未归一公告写法（出现 >=2 次、非噪声）；
 *   ② token 相似度召回同国/全局候选（shared>=2 且 containment/jaccard 过门槛）；
 *   ③ LLM 批量判定「同机构？」，输出置信度；
 *   ④ 默认落盘 runtime/buyer-dedupe-suggestions.tsv；--apply 时高置信度直接登记别名
 *      （source='llm-dedupe'）并把候选标记 merged，随后可跑 buyer-rematch.ts 回填公告。
 *
 * 用法：
 *   npx tsx scripts/tools/buyer-dedupe-suggest.ts --limit=100            # DRY
 *   npx tsx scripts/tools/buyer-dedupe-suggest.ts --limit=100 --apply
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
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
const LIMIT = Number((process.argv.find((a) => a.startsWith("--limit=")) ?? "--limit=100").split("=")[1]) || 100;
const MIN_COUNT = 2;
const MIN_CONFIDENCE = 0.9;
const MAX_DF = 800; // 出现于超过 N 个实体的 token 太泛，不用于召回
const BATCH = 5;

const { normalizeBuyerKey } = await import("../../src/lib/services/buyer/normalize");
const { isLikelyNonOrgName } = await import("../../src/lib/services/buyer/name-quality");
const { buyerNameTokens, scoreBuyerNames, isPlausibleDedupeCandidate } = await import(
  "../../src/lib/services/buyer/similarity"
);

const API_KEY = process.env.DEEPSEEK_API_KEY || process.env.MY_DEEPSEEK_API_KEY || "";
if (!API_KEY) {
  console.error("[dedupe] 缺少 DEEPSEEK_API_KEY");
  process.exit(1);
}
const BASE_URL = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
const MODEL = process.env.BUYER_DEDUPE_MODEL || "deepseek-chat";

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 2,
  connectTimeout: 20_000,
});

// ① 未归一写法
const [rawRows] = await pool.query<RowDataPacket[]>(
  `SELECT TRIM(buyer_name_raw) raw, country_code cc, COUNT(*) n
     FROM notice
    WHERE lifecycle = 1 AND (buyer_id IS NULL OR buyer_id = 0)
      AND buyer_name_raw IS NOT NULL AND TRIM(buyer_name_raw) <> ''
    GROUP BY TRIM(buyer_name_raw), country_code
   HAVING COUNT(*) >= ?
    ORDER BY n DESC
    LIMIT ?`,
  [MIN_COUNT, LIMIT],
);
const targets = rawRows
  .map((r) => ({ raw: String(r.raw), cc: String(r.cc ?? "").trim().toUpperCase(), n: Number(r.n) }))
  .filter((r) => !isLikelyNonOrgName(r.raw));
console.log(`[dedupe] 待判写法 ${targets.length} 个`);

// ② 实体与 token 倒排索引
const [entityRows] = await pool.query<RowDataPacket[]>(
  `SELECT buyer_id, canonical_name, name_zh, country_code
     FROM buyer WHERE status = 'active' AND canonical_name IS NOT NULL AND TRIM(canonical_name) <> ''`,
);
type Entity = { id: number; canonical: string; zh: string; cc: string; tokens: string[] };
const entities: Entity[] = entityRows.map((r) => ({
  id: Number(r.buyer_id),
  canonical: String(r.canonical_name),
  zh: r.name_zh ? String(r.name_zh) : "",
  cc: String(r.country_code ?? "").trim().toUpperCase(),
  tokens: buyerNameTokens(r.canonical_name),
}));
console.log(`[dedupe] 实体 ${entities.length} 个`);

const index = new Map<string, number[]>();
entities.forEach((e, i) => {
  for (const t of e.tokens) {
    const list = index.get(t);
    if (list) list.push(i);
    else index.set(t, [i]);
  }
});

function shortlist(target: { raw: string; cc: string }): Array<{ entity: Entity; score: ReturnType<typeof scoreBuyerNames> }> {
  const tokens = buyerNameTokens(target.raw);
  const seen = new Set<number>();
  for (const t of tokens) {
    const list = index.get(t);
    if (!list || list.length > MAX_DF) continue;
    for (const i of list) seen.add(i);
  }
  const scored = [];
  for (const i of seen) {
    const e = entities[i]!;
    if (target.cc && e.cc && e.cc !== target.cc) continue;
    const score = scoreBuyerNames(tokens, e.tokens);
    if (isPlausibleDedupeCandidate(score)) scored.push({ entity: e, score });
  }
  return scored.sort((a, b) => b.score.containment - a.score.containment).slice(0, 2);
}

const work = targets
  .map((t) => ({ ...t, candidates: shortlist(t) }))
  .filter((w) => w.candidates.length > 0);
console.log(`[dedupe] 有候选的写法 ${work.length} 个（其余无召回）`);

// ③ LLM 批量判定
const results: Array<{
  cc: string; raw: string; n: number; candidateId: number; canonical: string; zh: string; same: boolean; confidence: number;
}> = [];

async function judgeBatch(batch: typeof work): Promise<Array<{ i: number; candidate: number; same: boolean; confidence: number }>> {
  const lines = batch.map((w, i) => {
    const cands = w.candidates
      .map((c) => `   - id=${c.entity.id} ${c.entity.canonical}${c.entity.zh ? `（${c.entity.zh}）` : ""}`)
      .join("\n");
    return `${i + 1}. [${w.cc}] ${w.raw}\n候选：\n${cands}`;
  });
  const prompt = [
    "判断“待判定名称”与候选机构是否为同一机构（同一政府部门/公司/国际组织，仅大小写、缩写、附属部门、地址后缀差异算同一）。",
    "不确定就 same=false。只输出 JSON 数组：",
    '[{"i":1,"candidate":123,"same":true,"confidence":0.92}]',
    "",
    ...lines,
  ].join("\n");
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({ model: MODEL, temperature: 0, messages: [{ role: "user", content: prompt }] }),
  });
  if (!res.ok) throw new Error(`LLM_HTTP_${res.status}`);
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = (json.choices?.[0]?.message?.content ?? "").replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const arr = JSON.parse(content) as Array<{ i?: number; candidate?: number; same?: boolean; confidence?: number }>;
  return arr.map((x) => ({
    i: Number(x.i),
    candidate: Number(x.candidate),
    same: x.same === true,
    confidence: Math.max(0, Math.min(1, Number(x.confidence) || 0)),
  }));
}

for (let i = 0; i < work.length; i += BATCH) {
  const batch = work.slice(i, i + BATCH);
  try {
    const verdicts = await judgeBatch(batch);
    batch.forEach((w, k) => {
      const v = verdicts.find((x) => x.i === k + 1);
      if (!v || !v.same) return;
      const match = w.candidates.find((c) => c.entity.id === v.candidate);
      if (!match) return;
      results.push({
        cc: w.cc, raw: w.raw, n: w.n,
        candidateId: match.entity.id, canonical: match.entity.canonical, zh: match.entity.zh,
        same: true, confidence: v.confidence,
      });
    });
    console.log(`[dedupe] ${Math.min(i + BATCH, work.length)}/${work.length}，命中 ${results.length}`);
  } catch (err) {
    console.warn(`[dedupe] 批次失败: ${(err as Error).message}`);
  }
}

mkdirSync("runtime", { recursive: true });
const tsv = "runtime/buyer-dedupe-suggestions.tsv";
writeFileSync(
  tsv,
  results.map((r) => [r.cc, r.raw, r.candidateId, r.canonical, r.zh, r.confidence.toFixed(2)].join("\t")).join("\n") + "\n",
  "utf8",
);
const high = results.filter((r) => r.confidence >= MIN_CONFIDENCE);
console.log(`[dedupe] 同名判定 ${results.length} 条，高置信 ${high.length} 条，已落盘 ${tsv}`);

if (APPLY && high.length) {
  let inserted = 0;
  for (const r of high) {
    const aliasKey = createHash("sha256").update(`${r.cc}|${r.raw}`).digest("hex");
    const [exists] = await pool.query<RowDataPacket[]>(`SELECT 1 FROM buyer_alias WHERE alias_key = ? LIMIT 1`, [aliasKey]);
    if (exists.length) continue;
    await pool.query(
      `INSERT INTO buyer_alias (alias_key, buyer_id, alias, country_code, source, norm_key, norm_version)
       VALUES (?, ?, ?, ?, 'llm-dedupe', ?, 2)
       ON DUPLICATE KEY UPDATE buyer_id = VALUES(buyer_id)`,
      [aliasKey, r.candidateId, r.raw, r.cc, normalizeBuyerKey(r.raw)],
    );
    await pool.query(
      `UPDATE buyer_candidate SET status = 'merged', suggested_buyer_id = ?
        WHERE candidate_key = SHA2(CONCAT(COALESCE(country_code,''), '|', ?), 256)`,
      [r.candidateId, r.raw],
    );
    inserted += 1;
  }
  console.log(`[dedupe] 已登记别名 ${inserted} 条（source=llm-dedupe）；跑 buyer-rematch.ts 回填公告`);
} else {
  console.log("[dedupe] DRY；确认 TSV 后加 --apply。");
}

await pool.end();
process.exit(0);

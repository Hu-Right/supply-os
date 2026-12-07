/**
 * 买家名批量译名（P2）：未归一公告的「展示用中文名」
 *
 * 背景：买家中文名只来自 buyer.name_zh（实体级、人工 seed）。未归一的公告
 *       （buyer_id 为空）没有任何中文名，前端只能回退显示外文原名。
 *       本脚本用平台 DeepSeek 批量翻译这些原始名，结果默认落盘审阅，
 *       `--apply` 时写入 notice.buyer_name_zh（只改 buyer_id 为空的公告，不动实体）。
 *
 * 口径：
 *  - 意译优先（Ministry of Health → 卫生部），不做音译；
 *  - 输出必须是纯中文（复用 isPureChineseBuyerName 校验，不合格丢弃）；
 *  - 噪声名（地址碎片/办公室代号）直接跳过（name-quality）。
 *
 * 用法：
 *   npx tsx scripts/tools/buyer-name-translate.ts --limit=200          # DRY，落盘 TSV
 *   npx tsx scripts/tools/buyer-name-translate.ts --limit=200 --apply
 *   npx tsx scripts/tools/buyer-name-translate.ts --min-count=1 --limit=5000 --concurrency=8 --apply
 *
 * --min-count 控制「同一写法至少出现几次」才翻译（默认 3）；--concurrency 控制并发批次数。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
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
const LIMIT = Number((process.argv.find((a) => a.startsWith("--limit=")) ?? "--limit=200").split("=")[1]) || 200;
const BATCH = 20;
const CONCURRENCY = Number((process.argv.find((a) => a.startsWith("--concurrency=")) ?? "--concurrency=8").split("=")[1]) || 8;
const MIN_COUNT = Number((process.argv.find((a) => a.startsWith("--min-count=")) ?? "--min-count=3").split("=")[1]) || 3;
const TSV_PATH = "runtime/buyer-name-translations.tsv";
mkdirSync("runtime", { recursive: true });

const { isPureChineseBuyerName, stripForeignSegments } = await import("../../src/lib/services/buyer/normalize");
const { isLikelyNonOrgName } = await import("../../src/lib/services/buyer/name-quality");

const API_KEY = process.env.DEEPSEEK_API_KEY || process.env.MY_DEEPSEEK_API_KEY || "";
if (!API_KEY) {
  console.error("[translate] 缺少 DEEPSEEK_API_KEY，无法翻译");
  process.exit(1);
}
const BASE_URL = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
const MODEL = process.env.BUYER_TRANSLATE_MODEL || "deepseek-chat";

const pool: Pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 2,
  connectTimeout: 20_000,
});

const [rows] = await pool.query<RowDataPacket[]>(
  `SELECT TRIM(buyer_name_raw) raw, country_code cc, COUNT(*) n
     FROM notice
    WHERE lifecycle = 1 AND (buyer_id IS NULL OR buyer_id = 0)
      AND buyer_name_raw IS NOT NULL AND TRIM(buyer_name_raw) <> ''
      AND (buyer_name_zh IS NULL OR TRIM(buyer_name_zh) = '')
    GROUP BY TRIM(buyer_name_raw), country_code
   HAVING COUNT(*) >= ?
    ORDER BY n DESC, raw
    LIMIT ?`,
  [MIN_COUNT, LIMIT],
);
console.log(`[translate] 候选 ${rows.length} 个（出现 >=${MIN_COUNT} 次、无中文名）`);

const todo = rows
  .map((r) => ({ raw: String(r.raw), cc: String(r.cc ?? ""), n: Number(r.n) }))
  .filter((r) => !isLikelyNonOrgName(r.raw));
console.log(`[translate] 去噪后 ${todo.length} 个`);

type Result = { raw: string; cc: string; n: number; zh: string };
const results: Result[] = [];

async function translateBatch(batch: typeof todo): Promise<string[]> {
  const list = batch.map((b, i) => `${i}. [${b.cc}] ${b.raw}`).join("\n");
  const prompt = [
    "你是国际采购公告的机构名翻译器。把下列机构名翻译成简体中文全称：",
    "1) 意译优先（Ministry of Health → 卫生部），不要音译；",
    "2) 保留机构层级与专名，城市/地区用通用译名；",
    "3) 中文里不得出现任何拉丁字母；",
    "4) 无法确定时输出空字符串。",
    '只输出 JSON 数组，形如 [{"i":0,"zh":"卫生部"}]，不要解释。',
    "",
    list,
  ].join("\n");

  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    signal: AbortSignal.timeout(90_000),
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.1,
      max_tokens: 8000,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`LLM_HTTP_${res.status}`);
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = json.choices?.[0]?.message?.content ?? "";
  const cleaned = content.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  // 模型偶尔在 JSON 前后补一句解释；只取第一个 '[' 到最后一个 ']'，避免整批丢译名。
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start < 0 || end <= start) throw new Error("LLM_NO_JSON_ARRAY");
  const arr = JSON.parse(cleaned.slice(start, end + 1)) as Array<{ i?: number; zh?: string }>;
  const out = new Array<string>(batch.length).fill("");
  for (const item of arr) {
    const idx = Number(item.i);
    if (Number.isInteger(idx) && idx >= 0 && idx < out.length) out[idx] = String(item.zh ?? "").trim();
  }
  return out;
}

for (let i = 0; i < todo.length; i += BATCH * CONCURRENCY) {
  const group = todo.slice(i, i + BATCH * CONCURRENCY);
  const batches: Array<typeof todo> = [];
  for (let j = 0; j < group.length; j += BATCH) batches.push(group.slice(j, j + BATCH));

  const outcomes = await Promise.all(
    batches.map(async (batch) => {
      try {
        return { batch, zhList: await translateBatch(batch) };
      } catch (err) {
        console.warn(`[translate] 批次失败（${batch.length} 个）: ${(err as Error).message}`);
        return null;
      }
    }),
  );

  for (const outcome of outcomes) {
    if (!outcome) continue;
    outcome.batch.forEach((b, k) => {
      let zh = outcome.zhList[k] ?? "";
      if (zh && !isPureChineseBuyerName(zh)) zh = stripForeignSegments(zh);
      if (zh && isPureChineseBuyerName(zh) && !isLikelyNonOrgName(zh)) {
        results.push({ ...b, zh });
      }
    });
  }

  // 每轮落盘，任务中断也能保住已完成译名（下一轮按库里的空值重跑即可续）
  writeFileSync(
    TSV_PATH,
    results.map((r) => [r.cc, r.raw, r.zh, String(r.n)].join("\t")).join("\n") + "\n",
    "utf8",
  );
  console.log(
    `[translate] ${Math.min(i + BATCH * CONCURRENCY, todo.length)}/${todo.length} 完成，已得 ${results.length} 条合格译名`,
  );
}

console.log(`[translate] 合格 ${results.length} 条，已落盘 ${TSV_PATH}`);

if (APPLY && results.length) {
  await pool.query(`CREATE TEMPORARY TABLE tmp_buyer_zh (
    raw_name varchar(500) NOT NULL,
    cc char(2) NOT NULL,
    zh varchar(500) NOT NULL,
    KEY ix_raw (raw_name(191), cc)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);

  for (let i = 0; i < results.length; i += 200) {
    const chunk = results.slice(i, i + 200);
    await pool.query(
      `INSERT INTO tmp_buyer_zh (raw_name, cc, zh) VALUES ${chunk.map(() => "(?,?,?)").join(",")}`,
      chunk.flatMap((r) => [r.raw, r.cc, r.zh]),
    );
  }
  const [res] = await pool.query(
    `UPDATE notice n
       JOIN tmp_buyer_zh t
         ON n.buyer_name_raw = t.raw_name
        AND COALESCE(n.country_code, '') = t.cc
        SET n.buyer_name_zh = t.zh
      WHERE n.lifecycle = 1 AND (n.buyer_id IS NULL OR n.buyer_id = 0)
        AND (n.buyer_name_zh IS NULL OR TRIM(n.buyer_name_zh) = '')`,
  );
  console.log(`[translate] 写库完成：更新 ${Number((res as { affectedRows?: number }).affectedRows ?? 0)} 条公告`);
} else {
  console.log("[translate] DRY 模式；确认 TSV 后加 --apply 写入 notice.buyer_name_zh。");
}

await pool.end();
process.exit(0);

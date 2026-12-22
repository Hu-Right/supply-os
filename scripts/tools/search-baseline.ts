/**
 * 搜索评测基线 —— 读取固定评测词集，调用与线上同一个搜索服务并记录当前结果。
 *
 * 用法：
 *   npx tsx --conditions=react-server --env-file=.env scripts/tools/search-baseline.ts \
 *     docs/search/eval-queries.json docs/search/baseline-YYYY-MM-DD.json
 *
 * 说明：直接调用 searchUnified，不经过 /api/notices/unified-search，避免把评测查询写进
 * 用户搜索日志；读索引只读，不修改任何生产数据。
 */
import { readFile, writeFile } from "node:fs/promises";
import { getPool } from "@/lib/db/pool";
import { searchUnified } from "@/lib/services/search-orchestrator";

interface EvalQuery {
  id: string;
  query: string;
  category: string;
  note?: string;
}

interface TopItem {
  id: number;
  title: string;
  titleOrig: string;
  countryCode: string | null;
  buyer: string | null;
}

const inputPath = process.argv[2] || "docs/search/eval-queries.json";
const outputPath = process.argv[3] || "docs/search/baseline.json";
const entries = JSON.parse(await readFile(inputPath, "utf8")) as EvalQuery[];
const pool = getPool();
const results: Array<Record<string, unknown>> = [];

for (const entry of entries) {
  const all: any = await searchUnified(pool, { q: entry.query, page: 1, pageSize: 3, matchMode: "all" });
  let anyTotal: number | null = null;
  let anyTop: TopItem[] = [];
  if (all.total === 0 && entry.query.trim().split(/\s+/).length > 1) {
    const any: any = await searchUnified(pool, { q: entry.query, page: 1, pageSize: 3, matchMode: "any" });
    anyTotal = any.total;
    anyTop = (any.items as any[]).slice(0, 3).map((it) => ({
      id: Number(it.id),
      title: String(it.titleZh || it.titleOrig || ""),
      titleOrig: String(it.titleOrig || ""),
      countryCode: it.countryCode ?? null,
      buyer: it.buyerNameZh || it.buyerNameRaw || null,
    }));
  }
  const [statRows] = await pool.query(
    `SELECT COUNT(*) AS n, SUM(result_cnt = 0) AS zero, MAX(created_at) AS lastAt
       FROM user_search_log
      WHERE q_norm = ? AND created_at >= NOW() - INTERVAL 30 DAY AND is_bot = 0
        AND COALESCE(JSON_EXTRACT(filters, '$.page'), 1) = 1`,
    [entry.query.toLowerCase()],
  );
  const stat = (statRows as any[])[0] || {};
  results.push({
    ...entry,
    total: all.total,
    fallback: all.fallback ?? null,
    anyTotal,
    anyTop,
    logCount30d: Number(stat.n || 0),
    logZero30d: Number(stat.zero || 0),
    lastLoggedAt: stat.lastAt ?? null,
    top: (all.items as any[]).slice(0, 3).map((it) => ({
      id: Number(it.id),
      title: String(it.titleZh || it.titleOrig || ""),
      titleOrig: String(it.titleOrig || ""),
      countryCode: it.countryCode ?? null,
      buyer: it.buyerNameZh || it.buyerNameRaw || null,
    } satisfies TopItem)),
  });
  console.error(`[baseline] ${entry.id} ${entry.query.slice(0, 36)} => ${all.total}`);
}

await writeFile(
  outputPath,
  JSON.stringify({
    runAt: new Date().toISOString(),
    logWindow: "last 30 days from runAt; first page; is_bot=0; keyword queries only",
    queryFile: inputPath,
    queries: results,
  }, null, 2) + "\n",
  "utf8",
);
console.error(`[baseline] wrote ${results.length} queries to ${outputPath}`);
process.exit(0);

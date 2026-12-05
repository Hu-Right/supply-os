/**
 * 门禁 SWS：公告推送脚本的取数口径必须与 sitemap 单一事实源一致（源码静态扫描）
 *
 * 背景（2026-12-05）：`scripts/tools/push-new-notices.mts` 曾在文件头写下
 * 「两处的 WHERE 文本应逐字一致，改 indexable.ts 时必须同步本文件」——
 * 这条**人工同步约定已经失败过一次**：2026-12-03 主表切 `notice` 后，
 * sitemap 侧改了、脚本没改，于是脚本继续用 `bid_notices.id` 拼 URL：
 *
 *   notice.id      1 … 833,290
 *   bid_notices.id 423 … 1,793,791,494
 *
 * 实测后果：id > 833,290 的 URL 生产返回 404（1793791494 → 404）；
 * 落在重叠区间的 200 但指向**另一条公告**（串号）。两种都是负向信号且静默。
 *
 * 规则：
 *   W1) 脚本内联的 `INDEXABLE_NOTICE_WHERE` 必须与 `indexable.ts` 逐字一致（忽略空白）；
 *   W2) 脚本内联的 `SITEMAP_NOTICE_WHERE` 必须与 `indexable.ts` 逐字一致（忽略空白，
 *       允许模板插值 `${INDEXABLE_NOTICE_WHERE}` 的写法差异）；
 *   W3) 脚本代码不得再引用旧表 `bid_notices` / `notice_public`（注释里说明历史可以）；
 *   W4) 脚本必须以 `FROM notice n` 取数，且游标版本常量存在（id 语义 = notice.id）。
 *
 * 为什么在门禁里 import 而不是让脚本 import：生产机只有 standalone 产物与 scripts/，
 * 没有 src 树，脚本不能 import 服务端模块；门禁跑在仓库/CI 上，可以。
 *
 * 用法：npx tsx scripts/gates/check-seo-where-sync.ts
 * @limits 只读源码扫描，不连库。
 */
import { readFileSync } from "node:fs";
import {
  INDEXABLE_NOTICE_WHERE,
  SITEMAP_NOTICE_WHERE,
} from "../../src/lib/services/seo/indexable";

const SCRIPT = "scripts/tools/push-new-notices.mts";

const fails: string[] = [];

const raw = readFileSync(SCRIPT, "utf8");
/** 去注释后的代码面：注释里允许出现历史表名与 SQL 片段，不算违规 */
const code = raw
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n")
  .filter((line) => !line.trim().startsWith("//"))
  .join("\n");

/** 空白归一：格式（换行/缩进）可以随便改，token 序列必须一致 */
const norm = (s: string): string => s.replace(/\s+/g, " ").trim();

/** 取脚本里的 `const NAME = \`...\`;` 模板字面量内容 */
function grabTemplate(name: string): string | null {
  const re = new RegExp(`const\\s+${name}\\s*=\\s*\`([\\s\\S]*?)\`;`);
  const m = code.match(re);
  return m ? m[1] : null;
}

// ── W1 内容门槛 ────────────────────────────────────────────────────────────
const scriptIndexable = grabTemplate("INDEXABLE_NOTICE_WHERE");
if (!scriptIndexable) {
  fails.push(`W1 脚本里找不到 const INDEXABLE_NOTICE_WHERE = \`...\`;`);
} else if (norm(scriptIndexable) !== norm(INDEXABLE_NOTICE_WHERE)) {
  fails.push(
    "W1 脚本的 INDEXABLE_NOTICE_WHERE 与 src/lib/services/seo/indexable.ts 不一致\n" +
      `      脚本：${norm(scriptIndexable)}\n` +
      `      口径：${norm(INDEXABLE_NOTICE_WHERE)}`,
  );
}

// ── W2 sitemap 集合（含平台 RFQ 过审条件）─────────────────────────────────
const scriptSitemap = grabTemplate("SITEMAP_NOTICE_WHERE");
// 口径侧把已展开的插值还原成 ${INDEXABLE_NOTICE_WHERE}，与脚本写法对齐后再比
const canonSitemap = SITEMAP_NOTICE_WHERE.replace(INDEXABLE_NOTICE_WHERE, "${INDEXABLE_NOTICE_WHERE}");
if (!scriptSitemap) {
  fails.push(`W2 脚本里找不到 const SITEMAP_NOTICE_WHERE = \`...\`;`);
} else if (norm(scriptSitemap) !== norm(canonSitemap)) {
  fails.push(
    "W2 脚本的 SITEMAP_NOTICE_WHERE 与 src/lib/services/seo/indexable.ts 不一致\n" +
      `      脚本：${norm(scriptSitemap)}\n` +
      `      口径：${norm(canonSitemap)}`,
  );
}

// ── W3 旧表不得回流 ───────────────────────────────────────────────────────
// 只看「SQL 面」：普通字符串字面量先抹掉，否则运行时提示语里提到旧表名也会误报
// （例如「旧游标（bid_notices id 空间）已作废」这句日志）。模板字面量要保留 —— SQL 在里面。
const sqlFace = code
  .replace(/"(?:[^"\\]|\\.)*"/g, '""')
  .replace(/'(?:[^'\\]|\\.)*'/g, "''");
for (const legacy of ["bid_notices", "notice_public"]) {
  if (new RegExp(`\\b${legacy}\\b`).test(sqlFace)) {
    fails.push(`W3 脚本 SQL 仍引用旧表 ${legacy}（URL id 语义是 notice.id，旧表主键会串号/404）`);
  }
}

// ── W4 取数与游标口径 ─────────────────────────────────────────────────────
if (!/FROM\s+notice\s+n\b/.test(code)) {
  fails.push("W4 脚本取数必须写 `FROM notice n`（单表，id = notice.id）");
}
if (!/const\s+CURSOR_VERSION\s*=\s*(\d+)/.test(code)) {
  fails.push("W4 脚本缺少 CURSOR_VERSION 常量（旧游标必须能被识别并作废）");
}

if (fails.length) {
  for (const f of fails) console.error("  ✗ " + f);
  console.error("✗ 推送脚本口径同步门禁未通过");
  process.exit(1);
}
console.log(
  "✓ 推送脚本口径同步门禁通过（W1/W2 WHERE 与 indexable.ts 一致 / " +
    "W3 无旧表 bid_notices·notice_public / W4 取数走 notice 且带游标版本）",
);

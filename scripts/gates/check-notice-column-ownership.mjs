import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

/**
 * 列所有权契约漂移守卫（采集器 ↔ 门户）
 *
 * 背景：notice 列所有权在两个仓库各有一份手工维护的镜像——
 *   采集器：config/service_target.json（列清单锚）+ src/data_collection/sinks/mysql.py
 *           （DOWNSTREAM_PROTECTED_COLUMNS / KEEP_ON_UPDATE，搬运/重抓的保留语义）；
 *   门户：  scripts/tools/notice-sync-sql.cjs（NOTICE_COLUMNS / DOWNSTREAM / KEEP）。
 * 2026-12-18 人工核对时集合零漂移；本门禁把「手工镜像」变成可执行断言——任何一侧
 * 改列清单而另一侧没跟，lint 直接失败，不再靠人肉对齐。
 *
 * 断言：
 *   O1) 可写列集合相等：service_target.columns 过滤 owner ∈ {generated,legacy}（49 列）
 *       ↔ 门户 NOTICE_COLUMNS（49 列）。
 *   O2) 下游保护列集合相等：mysql.py DOWNSTREAM_PROTECTED_COLUMNS ↔ 门户同名清单（15 列）。
 *   O3) KEEP_ON_UPDATE 集合相等：mysql.py（3 列字面量 ∪ 下游保护）↔ 门户（18 列）。
 *   O4) 已登记例外：`deadline_state` 在 service_target 与投影/门户清单里的顺序不同——
 *       本门禁只比集合，不比顺序（INSERT 列序由各自投影决定，功能无关）。
 *
 * 采集器仓库定位：COLLECTOR_REPO env 覆盖，默认兄弟目录 ../tender-data-collection；
 * 仓库不存在时 SKIP（exit 0 并打印原因）——纯门户/CI 环境没有采集器仓库不算失败。
 * 违规 exit 1，供 npm run lint 拦截。
 */

const portalRoot = process.cwd();
const collectorRoot =
  process.env.COLLECTOR_REPO || path.resolve(portalRoot, "..", "tender-data-collection");

const serviceTargetPath = path.join(collectorRoot, "config", "service_target.json");
const mysqlPyPath = path.join(collectorRoot, "src", "data_collection", "sinks", "mysql.py");

if (!fs.existsSync(serviceTargetPath) || !fs.existsSync(mysqlPyPath)) {
  console.log(
    `[column-ownership] SKIP：采集器仓库不在 ${collectorRoot}（可用 COLLECTOR_REPO env 指定），无法比对列所有权契约。`,
  );
  process.exit(0);
}

const require = createRequire(import.meta.url);
const portal = require(path.join(portalRoot, "scripts", "tools", "notice-sync-sql.cjs"));

/** 从 mysql.py 抽取一个 `NAME = frozenset({...})` 的字符串元素集合（容忍跨行排版） */
function extractFrozenSet(pySource, name) {
  const start = pySource.indexOf(`${name} = frozenset(`);
  if (start < 0) throw new Error(`mysql.py 中找不到 ${name}`);
  const bodyStart = pySource.indexOf("{", start);
  const bodyEnd = pySource.indexOf("}", bodyStart);
  const body = pySource.slice(bodyStart + 1, bodyEnd);
  return new Set([...body.matchAll(/"([a-z_0-9]+)"/g)].map((m) => m[1]));
}

const problems = [];

// ── O1：可写列集合（49）──
const target = JSON.parse(fs.readFileSync(serviceTargetPath, "utf8"));
const collectorWritable = new Set(
  (target.columns ?? [])
    .filter((col) => col.owner !== "generated" && col.owner !== "legacy")
    .map((col) => col.name),
);
const portalNotice = new Set(portal.NOTICE_COLUMNS);
const onlyCollector = [...collectorWritable].filter((c) => !portalNotice.has(c));
const onlyPortal = [...portalNotice].filter((c) => !collectorWritable.has(c));
if (onlyCollector.length || onlyPortal.length) {
  problems.push(
    `O1 可写列集合漂移：采集器多 [${onlyCollector.join(", ")}]，门户多 [${onlyPortal.join(", ")}]；` +
      `两侧应同为 ${portal.NOTICE_COLUMNS.length} 列（采集器实为 ${collectorWritable.size}）`,
  );
}

// ── O2：下游保护列集合（15）──
const pySource = fs.readFileSync(mysqlPyPath, "utf8");
const collectorProtected = extractFrozenSet(pySource, "DOWNSTREAM_PROTECTED_COLUMNS");
const portalProtected = new Set(portal.DOWNSTREAM_PROTECTED_COLUMNS);
const protOnlyCollector = [...collectorProtected].filter((c) => !portalProtected.has(c));
const protOnlyPortal = [...portalProtected].filter((c) => !collectorProtected.has(c));
if (protOnlyCollector.length || protOnlyPortal.length) {
  problems.push(
    `O2 下游保护列漂移：采集器多 [${protOnlyCollector.join(", ")}]，门户多 [${protOnlyPortal.join(", ")}]`,
  );
}

// ── O3：KEEP_ON_UPDATE 集合（18）──
const collectorKeepLiteral = extractFrozenSet(pySource, "KEEP_ON_UPDATE");
const collectorKeep = new Set([...collectorKeepLiteral, ...collectorProtected]);
const portalKeep = new Set(portal.KEEP_ON_UPDATE);
const keepOnlyCollector = [...collectorKeep].filter((c) => !portalKeep.has(c));
const keepOnlyPortal = [...portalKeep].filter((c) => !collectorKeep.has(c));
if (keepOnlyCollector.length || keepOnlyPortal.length) {
  problems.push(
    `O3 KEEP_ON_UPDATE 漂移：采集器多 [${keepOnlyCollector.join(", ")}]，门户多 [${keepOnlyPortal.join(", ")}]`,
  );
}

// ── 内部自洽：门户 UPDATE 列 = NOTICE − KEEP ──
const portalUpdate = new Set(portal.NOTICE_UPDATE_COLUMNS);
const expectedUpdate = new Set([...portalNotice].filter((c) => !portalKeep.has(c)));
const updateDrift = [...portalUpdate].filter((c) => !expectedUpdate.has(c));
if (updateDrift.length || portalUpdate.size !== expectedUpdate.size) {
  problems.push(
    `门户内部自洽失败：NOTICE_UPDATE_COLUMNS 与 NOTICE_COLUMNS − KEEP_ON_UPDATE 不一致，多 [${updateDrift.join(", ")}]`,
  );
}

if (problems.length) {
  console.error("[column-ownership] ✗ 列所有权契约漂移（采集器与门户必须同步修改列清单）：");
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    "  修改口：采集器 config/service_target.json + sinks/mysql.py；门户 scripts/tools/notice-sync-sql.cjs。",
  );
  process.exit(1);
}
console.log(
  `[column-ownership] ✓ 列所有权契约一致：可写列 ${portalNotice.size} / 下游保护 ${portalProtected.size} / KEEP ${portalKeep.size}`,
);

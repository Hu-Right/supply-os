#!/usr/bin/env node
/**
 * notice staging → 云端 crm.notice 的批量搬运（2026-12-17）
 *
 * 用途：采集器只写内网/本地 staging 的 notice 新主表及子表；本脚本是这些表写云库的
 * **唯一搬运者**。不改采集器产出的字段口径，只把同结构的行批量 upsert 到云库。
 *
 * 做法：
 *   · 增量：本地 notice.last_fetched_at 水位（带回看窗口）+ id 水位（捞回 last_fetched_at
 *     异常偏旧的新行）。候选按 (last_fetched_at, id) 升序，一页一页处理。
 *   · 主表：与 collector 的 build_upsert 同口径 —— INSERT 49 个采集器列，ON DUPLICATE
 *     KEY UPDATE 只动 33 个采集器拥有的列；翻译 / 抽取 / 买家 / 行业 / 商机 / first_fetched_at
 *     等云端下游列全部保留。
 *   · 子表：只为本次真正新增/更新的 notice 重建（notice_id 用云端的自增 id，不用本地的）。
 *     notice_ugt_label 只删采集器拥有行（method=ext_map/source），INSERT IGNORE，
 *     云端模型/人工（method=model/llm/rejudge…）行保留；其余采集器子表按 collector 的「先删后插」语义全量替换。
 *   · 每批一个小事务；瞬时锁等待/死锁/隧道断连回滚后指数退避重试。逐批落水位，可断点续搬。
 *   · 进度可见：开工先估候选总量，之后默认每 500 条打一行进度（累计/总量 · 新/更/跳 · 速率 · 耗时）。
 *   · 云端 last_fetched_at 不比本地旧的行跳过：回看窗口里已同步的行不会反复写；云端更新
 *     （例如仍在跑的旧 writer）也不会被本地旧版本倒灌。
 *
 * 配置（.env / 进程环境；进程环境优先）：
 *   SYNC_NOTICE_SOURCE_HOST      默认 127.0.0.1   本地/内网 staging MySQL
 *   SYNC_NOTICE_SOURCE_PORT      默认 3306
 *   SYNC_NOTICE_SOURCE_USER      默认 root
 *   SYNC_NOTICE_SOURCE_PASSWORD  默认空
 *   SYNC_NOTICE_SOURCE_DATABASE  默认 DB_NAME（再退 crm）
 *   NOTICE_SYNC_BATCH_SIZE       默认 50 条公告/批
 *   NOTICE_SYNC_LOOKBACK_SECONDS 默认 3600；上次水位往前回看的秒数
 *   NOTICE_SYNC_RETRIES          默认 3（首次之外）
 *   NOTICE_SYNC_RETRY_BASE_MS    默认 1000（第 n 次重试等 base * 2^(n-1)）
 *   NOTICE_SYNC_STATE_FILE       可选，水位文件路径（默认 scripts/tools/.notice-sync-watermark.json）
 *   NOTICE_SYNC_PROGRESS_EVERY   默认 500；每同步多少条打一行进度（--progress-every 可覆盖）
 *
 * 目标库沿用 daily-sync 的 DB_* / SYNC_TARGET_* 口径（默认 DB_PORT_JOBS ?? DB_PORT）。
 *
 * 用法：
 *   node scripts/tools/notice-sync.cjs                  # 增量搬运（可挂定时）
 *   node scripts/tools/notice-sync.cjs --dry-run        # 只读候选 + 打印统计，不写库、不推水位
 *   node scripts/tools/notice-sync.cjs --full           # 忽略已有水位，从本地全部重搬一遍
 *   node scripts/tools/notice-sync.cjs --init-watermark # 只把当前本地最大值记为已同步水位（不写云）
 *   node scripts/tools/notice-sync.cjs --limit=100      # 本轮最多处理 100 条公告
 *   node scripts/tools/notice-sync.cjs --batch-size=20 --print-config
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const mysql = require("mysql2/promise");
const ns = require("./notice-sync-sql.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const ENV_FILE = path.join(ROOT, ".env");
const DEFAULT_STATE_FILE = path.join(__dirname, ".notice-sync-watermark.json");
const DEDUP_LAST_LOG = path.join(__dirname, "notice-dedup.last.log");

function loadEnvFile(file) {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    if (process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(['"])([\s\S]*)\1$/, "$2");
    }
  }
}

loadEnvFile(ENV_FILE);

const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(name);
const argValue = (prefix) => {
  const found = argv.find((a) => a === prefix || a.startsWith(`${prefix}=`));
  if (!found) return undefined;
  if (found === prefix) return "true";
  return found.slice(prefix.length + 1);
};
const floatArg = (name, fallback) => {
  const raw = argValue(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} 必须是非负数: ${raw}`);
  return n;
};
const strEnv = (name, fallback = "") => process.env[name] ?? fallback;
const positiveIntEnv = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} 必须是正整数: ${raw}`);
  return n;
};

const DRY = hasFlag("--dry-run");
const FULL = hasFlag("--full");
const INIT_WATERMARK = hasFlag("--init-watermark");
const PRINT_CONFIG = hasFlag("--print-config");
const VERBOSE = hasFlag("--verbose");
const LIMIT = floatArg("--limit", 0);
const BATCH_SIZE = floatArg("--batch-size", positiveIntEnv("NOTICE_SYNC_BATCH_SIZE", 50));
if (!Number.isInteger(BATCH_SIZE) || BATCH_SIZE < 1) throw new Error("--batch-size 必须是正整数");
const LOOKBACK_SECONDS = floatArg(
  "--lookback",
  positiveIntEnv("NOTICE_SYNC_LOOKBACK_SECONDS", 3600),
);
const RETRIES = floatArg("--retries", positiveIntEnv("NOTICE_SYNC_RETRIES", 3));
const RETRY_BASE_MS = floatArg(
  "--retry-base-ms",
  positiveIntEnv("NOTICE_SYNC_RETRY_BASE_MS", 1000),
);
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const STATE_FILE = strEnv("NOTICE_SYNC_STATE_FILE", "") || DEFAULT_STATE_FILE;
const PROGRESS_EVERY = floatArg(
  "--progress-every",
  positiveIntEnv("NOTICE_SYNC_PROGRESS_EVERY", 500),
);
if (!Number.isInteger(PROGRESS_EVERY) || PROGRESS_EVERY < 1) {
  throw new Error("--progress-every 必须是正整数");
}

const SOURCE = {
  host: strEnv("SYNC_NOTICE_SOURCE_HOST", "127.0.0.1"),
  port: Number(strEnv("SYNC_NOTICE_SOURCE_PORT", "3306")) || 3306,
  user: strEnv("SYNC_NOTICE_SOURCE_USER", "root"),
  password: strEnv("SYNC_NOTICE_SOURCE_PASSWORD", ""),
  database: strEnv("SYNC_NOTICE_SOURCE_DATABASE") || strEnv("DB_NAME") || "crm",
  charset: "utf8mb4",
};
const TARGET = {
  host: strEnv("SYNC_TARGET_HOST", strEnv("DB_HOST", "127.0.0.1")),
  port:
    Number(strEnv("SYNC_TARGET_PORT", strEnv("DB_PORT_JOBS", strEnv("DB_PORT", "3307")))) ||
    3307,
  user: strEnv("SYNC_TARGET_USER", strEnv("DB_USER", "root")),
  password: strEnv("SYNC_TARGET_PASSWORD", strEnv("DB_PASSWORD", "")),
  database: strEnv("SYNC_TARGET_DATABASE", strEnv("DB_NAME", "crm")),
  charset: "utf8mb4",
};

/** 日志里的连接只显示 username@host:port/database，密码永不输出。 */
function describe(cfg) {
  return `${cfg.user}@${cfg.host}:${cfg.port}/${cfg.database}`;
}

const startedAt = Date.now();
const totals = {
  scanned: 0,
  inserted: 0,
  updated: 0,
  skipped: 0,
  childRows: 0,
  batches: 0,
};
let candidateTotal = 0;
let progressNext = PROGRESS_EVERY;

function log(...args) {
  console.log("[notice-sync]", ...args);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sameTarget() {
  return (
    String(SOURCE.host).toLowerCase() === String(TARGET.host).toLowerCase() &&
    Number(SOURCE.port) === Number(TARGET.port) &&
    String(SOURCE.database).toLowerCase() === String(TARGET.database).toLowerCase()
  );
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return {
      lastFetchedAt: Math.max(0, Math.floor(Number(raw.lastFetchedAt) || 0)),
      lastLocalId: Math.max(0, Math.floor(Number(raw.lastLocalId) || 0)),
    };
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { lastFetchedAt: 0, lastLocalId: 0 };
    }
    throw new Error(`读取 notice-sync 水位失败 ${STATE_FILE}: ${err.message}`);
  }
}

function saveState(state) {
  const payload = {
    lastFetchedAt: Math.max(0, Math.floor(Number(state.lastFetchedAt) || 0)),
    lastLocalId: Math.max(0, Math.floor(Number(state.lastLocalId) || 0)),
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${STATE_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
  fs.renameSync(tmp, STATE_FILE);
}

/**
 * 只验证「同步会用到的列」都在，缺列时给出可执行的错误而不是中途 SQL 报错。
 * 本地库如果是从旧版 baseline 建的，可能会缺 notice_external_code 等，必须先对齐 schema。
 */
async function assertSchema(conn, label) {
  const required = [
    ["notice", ["id", ...ns.NOTICE_COLUMNS]],
    ...ns.CHILD_TABLES.map((c) => [c.table, ["notice_id", ...c.columns]]),
  ];
  for (const [table, columns] of required) {
    const [rows] = await conn.query(
      `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    const present = new Set(rows.map((r) => String(r.name)));
    if (present.size === 0) {
      throw new Error(`${label} 缺表 ${table}（本地 staging 必须按云库 schema 同构建好）`);
    }
    const missing = columns.filter((c) => !present.has(c));
    if (missing.length > 0) {
      throw new Error(`${label}.${table} 缺列: ${missing.join(", ")}（先对齐云库 schema）`);
    }
  }
}

/** 取本地候选：按 last_fetched_at,id 升序，keyset 翻页，避免 OFFSET 越翻越慢。 */
async function fetchTimeBatch(conn, cutoff, cursor, limit) {
  const cols = ["id", ...ns.NOTICE_COLUMNS].map(ns.quoteIdentifier).join(", ");
  if (!cursor) {
    const [rows] = await conn.query(
      `SELECT ${cols} FROM \`notice\`
        WHERE last_fetched_at >= ?
        ORDER BY last_fetched_at ASC, id ASC LIMIT ?`,
      [cutoff, limit],
    );
    return rows;
  }
  const [rows] = await conn.query(
    `SELECT ${cols} FROM \`notice\`
      WHERE last_fetched_at >= ?
        AND (last_fetched_at > ? OR (last_fetched_at = ? AND id > ?))
      ORDER BY last_fetched_at ASC, id ASC LIMIT ?`,
    [cutoff, cursor.lastFetchedAt, cursor.lastFetchedAt, cursor.id, limit],
  );
  return rows;
}

/** 新行兜底：id > 上次 id 水位、last_fetched_at 又落回回看窗口之外的行。 */
async function fetchNewIdBatch(conn, afterId, maxId, beforeTs, limit) {
  const cols = ["id", ...ns.NOTICE_COLUMNS].map(ns.quoteIdentifier).join(", ");
  const [rows] = await conn.query(
    `SELECT ${cols} FROM \`notice\`
      WHERE id > ? AND id <= ? AND last_fetched_at < ?
      ORDER BY id ASC LIMIT ?`,
    [afterId, maxId, beforeTs, limit],
  );
  return rows;
}

/**
 * 一个主表 UPSERT 的字节预算：64KB JSON/长正文的公告很多时，把一批再拆成小段，
 * 防止单条 SQL 超过 max_allowed_packet 或把云库连接写满 60 秒。
 */
function splitByBytes(rows) {
  const chunks = [];
  let current = [];
  let bytes = 0;
  for (const row of rows) {
    let rowBytes = 0;
    for (const col of ns.NOTICE_COLUMNS) {
      const v = row[col];
      if (typeof v === "string") rowBytes += Buffer.byteLength(v, "utf8");
      else if (v && typeof v === "object") rowBytes += Buffer.byteLength(JSON.stringify(v), "utf8");
      else rowBytes += 8;
    }
    if (current.length > 0 && bytes + rowBytes > MAX_BATCH_BYTES) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += rowBytes;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * 在一个已开启的事务里同步一批本地公告。
 * 返回 {scanned, inserted, updated, skipped, childRows}；不 commit（调用方负责）。
 */
async function syncBatchInTransaction(conn, sourceConn, localRows) {
  const existingByKey = new Map();
  const pairSql = localRows.map(() => "(?, ?)").join(", ");
  const pairParams = localRows.flatMap((r) => [
    Number(r.platform_id),
    String(r.source_notice_id),
  ]);
  const [existingRows] = await conn.query(
    `SELECT id, platform_id, source_notice_id, last_fetched_at
       FROM \`notice\` WHERE (platform_id, source_notice_id) IN (${pairSql})`,
    pairParams,
  );
  for (const row of existingRows) existingByKey.set(ns.noticeKey(row), row);

  const stats = { scanned: localRows.length, inserted: 0, updated: 0, skipped: 0, childRows: 0 };
  const toWrite = [];
  for (const row of localRows) {
    const existing = existingByKey.get(ns.noticeKey(row));
    const action = ns.actionForLocalRow(row, existing);
    if (action === "skip") {
      stats.skipped += 1;
      continue;
    }
    if (action === "insert") stats.inserted += 1;
    else stats.updated += 1;
    toWrite.push(row);
  }
  if (toWrite.length === 0) return stats;

  // 主表：一个批次按字节再拆小段，每段一条多行 INSERT ... ON DUPLICATE KEY UPDATE。
  for (const chunk of splitByBytes(toWrite)) {
    const sql = ns.buildNoticeUpsertSql(chunk.length);
    const params = chunk.flatMap((row) => ns.noticeInsertValues(row));
    await conn.query(sql, params);
  }

  // 回查云端自增 id（不能依赖 insertId，已有行和 ODKU 会错位）。
  const writePairSql = toWrite.map(() => "(?, ?)").join(", ");
  const writePairParams = toWrite.flatMap((r) => [
    Number(r.platform_id),
    String(r.source_notice_id),
  ]);
  const [idRows] = await conn.query(
    `SELECT id, platform_id, source_notice_id FROM \`notice\`
      WHERE (platform_id, source_notice_id) IN (${writePairSql})`,
    writePairParams,
  );
  const cloudIdByKey = new Map();
  for (const row of idRows) cloudIdByKey.set(ns.noticeKey(row), Number(row.id));
  const localToCloudId = new Map();
  for (const row of toWrite) {
    const cloudId = cloudIdByKey.get(ns.noticeKey(row));
    if (!cloudId) {
      throw new Error(
        `主表 upsert 后回查不到云端 id: platform_id=${row.platform_id} source_notice_id=${row.source_notice_id}`,
      );
    }
    localToCloudId.set(Number(row.id), cloudId);
  }
  const cloudIds = [...new Set(localToCloudId.values())];
  const localIds = toWrite.map((r) => Number(r.id));
  const cloudIdSql = cloudIds.map(() => "?").join(", ");
  const localIdSql = localIds.map(() => "?").join(", ");

// 子表：照 collector 的 replace_children 语义重建。notice_ugt_label 保留云端下游行。
  for (const cfg of ns.CHILD_TABLES) {
    const table = ns.quoteIdentifier(cfg.table);
    const cols = cfg.columns.map(ns.quoteIdentifier).join(", ");
    await conn.query(ns.buildChildDeleteSql(cfg, cloudIds), cloudIds);
    // 子表必须从本地 staging 读，notice_id 用本地 id；写完主表后映射成云端 id。
    const [childRows] = await sourceConn.query(
      `SELECT notice_id, ${cols} FROM ${table} WHERE notice_id IN (${localIdSql})`,
      localIds,
    );
    const rows = cfg.preserveDownstream
      ? childRows.filter(
          (r) =>
            Number(r.source) === 1 ||
            (Number(r.source) === 2 && r.confidence !== null && r.confidence !== undefined),
        )
      : childRows;
    const remapped = ns.remapChildRows(cfg, rows, localToCloudId);
    for (let i = 0; i < remapped.length; i += 200) {
      const part = remapped.slice(i, i + 200);
      await conn.query(ns.buildChildInsertSql(cfg, part.length), part.flat());
      stats.childRows += part.length;
    }
  }
  return stats;
}

/**
 * 一个批次一个小事务；瞬时锁等待/死锁/连接抖动回滚后指数退避重试。
 * 重试前整个批次已回滚，重放是幂等的（主表 upsert + 子表先删后插）。
 */
async function syncBatchWithRetry(pool, sourceConn, localRows) {
  let attempt = 0;
  for (;;) {
    const conn = await pool.getConnection();
    let destroyed = false;
    try {
      // 只改会话级隔离级别，降低搬运事务的 gap lock 覆盖面；不依赖全局设置。
      await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await conn.beginTransaction();
      const stats = await syncBatchInTransaction(conn, sourceConn, localRows);
      await conn.commit();
      return stats;
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        /* connection may already be gone */
      }
      const transient = ns.isTransientError(err);
      if (transient && attempt < RETRIES) {
        attempt += 1;
        const delay = RETRY_BASE_MS * 2 ** (attempt - 1);
        log(
          `批次 ${localRows[0].id}~${localRows[localRows.length - 1].id} ` +
            `${err.code ?? "ERR"}: ${String(err.message).slice(0, 120)} · ${delay}ms 后重试 ${attempt}/${RETRIES}`,
        );
        if (err && err.fatal) {
          conn.destroy();
          destroyed = true;
        }
        await sleep(delay);
        continue;
      }
      err.noticeSyncBatch = `${localRows[0].id}~${localRows[localRows.length - 1].id}`;
      throw err;
    } finally {
      if (!destroyed) conn.release();
    }
  }
}

function addTotals(stats) {
  totals.scanned += stats.scanned;
  totals.inserted += stats.inserted;
  totals.updated += stats.updated;
  totals.skipped += stats.skipped;
  totals.childRows += stats.childRows;
  totals.batches += 1;
}

const fmtNum = (n) => n.toLocaleString("en-US");

/**
 * 进度行（默认每 500 条一行）：累计/总量 · 新/更/跳 · 速率 · 耗时。
 * 候选总量是开工时的近似值（采集器还在写入），跑超了就按实际数显示。
 */
function printProgressLine() {
  const elapsedMs = Date.now() - startedAt;
  const rate = elapsedMs > 0 ? Math.round((totals.scanned / elapsedMs) * 1000) : 0;
  const totalText = totals.scanned > candidateTotal ? `≥${fmtNum(candidateTotal)}` : fmtNum(candidateTotal);
  log(
    `进度 ${fmtNum(totals.scanned)} / ${totalText} 条 · ` +
      `新 ${fmtNum(totals.inserted)} · 更 ${fmtNum(totals.updated)} · 跳 ${fmtNum(totals.skipped)} · ` +
      `~${fmtNum(rate)} 条/秒 · 已跑 ${fmtElapsed(elapsedMs)}`,
  );
}

function maybePrintProgress() {
  if (totals.scanned < progressNext) return;
  while (progressNext <= totals.scanned) progressNext += PROGRESS_EVERY;
  printProgressLine();
}

/** 候选总量估计：时间窗 + id 兜底两个 pass 的行数。 */
async function countCandidates(source, runCutoff, state, maxIdAtStart) {
  const [[timeRow]] = await source.query(
    "SELECT COUNT(*) AS n FROM `notice` WHERE last_fetched_at >= ?",
    [runCutoff],
  );
  const [[idRow]] = await source.query(
    "SELECT COUNT(*) AS n FROM `notice` WHERE id > ? AND id <= ? AND last_fetched_at < ?",
    [state.lastLocalId, maxIdAtStart, runCutoff],
  );
  return { timePass: Number(timeRow.n) || 0, idPass: Number(idRow.n) || 0 };
}

function fmtElapsed(ms) {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

function printConfig() {
  console.log("SOURCE =", describe(SOURCE));
  console.log("TARGET =", describe(TARGET));
  console.log("state  =", STATE_FILE);
  console.log("batch  =", BATCH_SIZE, "lookback =", LOOKBACK_SECONDS, "retries =", RETRIES);
  console.log("progress-every =", PROGRESS_EVERY);
  console.log("collector columns =", ns.NOTICE_COLUMNS.length, "update columns =", ns.NOTICE_UPDATE_COLUMNS.length);
  console.log("child tables =", ns.CHILD_TABLES.map((c) => `${c.table}(${c.columns.length})`).join(", "));
}

/** 跨平台去重每日对账(notice-dedup-reconcile.ts --apply):新组收敛 + 主行失效重选。
 *  挂在搬运完成后跑——新公告当轮收敛。失败只告警不影响搬运;幂等,下轮自动重试。 */
function runDedupReconcile() {
  const tsxCli = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const dedupCli = path.join(ROOT, "scripts", "tools", "notice-dedup-reconcile.ts");
  let res;
  try {
    res = spawnSync(process.execPath, [tsxCli, dedupCli, "--apply"], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
      timeout: 10 * 60 * 1000,
      env: process.env,
      encoding: "utf8",
    });
  } catch (err) {
    log(`  [dedup] 对账拉起失败(不影响搬运;下轮重试): ${String(err && err.message ? err.message : err).slice(0, 200)}`);
    return;
  }
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
  try {
    fs.writeFileSync(DEDUP_LAST_LOG, output ? `${output}\n` : "");
  } catch { /* 落盘失败不阻断 */ }
  const lines = output.split(/\r?\n/).filter((l) => l.trim());
  if (res.error || res.status !== 0) {
    log(`  [dedup] 对账失败(不影响搬运;下轮重试): ${lines.slice(-1).join(" ").slice(0, 200) || `exit ${res.status}`}`);
    return;
  }
  if (lines.length) log(`  [dedup] ${lines.slice(-2).join(" | ")}`);
}

async function main() {
  if (PRINT_CONFIG) {
    printConfig();
    return;
  }
  if (sameTarget()) {
    throw new Error(
      `SOURCE 与 TARGET 指向同一个库（${describe(SOURCE)}），拒绝自搬。` +
        `请把 SYNC_NOTICE_SOURCE_* 指到本地/内网 staging。`,
    );
  }

  log(`源库 ${describe(SOURCE)} → 目标库 ${describe(TARGET)}（密码已掩码）`);
  log("表: notice + " + ns.CHILD_TABLES.map((c) => c.table).join(" / "));
  log(`水位文件 ${STATE_FILE}${DRY ? " · 本轮 DRY（不写库、不推水位）" : ""}${FULL ? " · FULL（忽略旧水位）" : ""}`);

  const source = await mysql.createConnection({
    ...SOURCE,
    connectTimeout: 15_000,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  let targetPool = null;
  try {
    await assertSchema(source, "本地 staging");
    if (INIT_WATERMARK) {
      const [[row]] = await source.query(
        `SELECT COALESCE(MAX(last_fetched_at), 0) AS ts, COALESCE(MAX(id), 0) AS id FROM \`notice\``,
      );
      const state = { lastFetchedAt: Number(row.ts), lastLocalId: Number(row.id) };
      saveState(state);
      log(`已把当前本地最大值记为水位: lastFetchedAt=${state.lastFetchedAt} lastLocalId=${state.lastLocalId}（未写云）`);
      return;
    }
    if (DRY) {
      // DRY 只连源库：候选统计不依赖云端；要判断 skip 则也允许不连。
      log("DRY 只读本地候选，不连接目标库。");
    } else {
      targetPool = mysql.createPool({
        ...TARGET,
        connectTimeout: 15_000,
        dateStrings: true,
        supportBigNumbers: true,
        bigNumberStrings: true,
        connectionLimit: 2,
        waitForConnections: true,
      });
      const [[srcId]] = await source.query("SELECT @@server_uuid AS uuid");
      const [[tgtId]] = await targetPool.query("SELECT @@server_uuid AS uuid");
      if (srcId.uuid && tgtId.uuid && String(srcId.uuid) === String(tgtId.uuid)) {
        throw new Error("SOURCE 与 TARGET 是同一台 MySQL（@@server_uuid 相同），拒绝自搬。");
      }
      await assertSchema(targetPool, "云端目标库");
    }

    const state = FULL ? { lastFetchedAt: 0, lastLocalId: 0 } : loadState();
    const [[maxRow]] = await source.query(
      `SELECT COALESCE(MAX(id), 0) AS maxId FROM \`notice\``,
    );
    const maxIdAtStart = Number(maxRow.maxId) || 0;
    const runCutoff = Math.max(0, state.lastFetchedAt - LOOKBACK_SECONDS);
    const hasState = !FULL && fs.existsSync(STATE_FILE);
    log(
      hasState
        ? `增量水位 lastFetchedAt=${state.lastFetchedAt} lastLocalId=${state.lastLocalId} · 回看 ${LOOKBACK_SECONDS}s → cutoff=${runCutoff}`
        : "未找到水位文件：本轮从本地全量候选开始（可用 --init-watermark 把当前存量先标记为已同步）。",
    );
    const cand = await countCandidates(source, runCutoff, state, maxIdAtStart);
    candidateTotal = cand.timePass + cand.idPass;
    log(
      `候选约 ${fmtNum(candidateTotal)} 条（时间窗 ${fmtNum(cand.timePass)} · id兜底 ${fmtNum(cand.idPass)}）· 每 ${fmtNum(PROGRESS_EVERY)} 条报一次进度`,
    );

    let processed = 0;
    let timePassCompleted = false;
    let cursor = null;
    while (LIMIT === 0 || processed < LIMIT) {
      const pageSize = LIMIT === 0 ? BATCH_SIZE : Math.min(BATCH_SIZE, LIMIT - processed);
      const rows = await fetchTimeBatch(source, runCutoff, cursor, pageSize);
      if (rows.length === 0) {
        timePassCompleted = true;
        break;
      }
      let stats;
      if (DRY) {
        // DRY：不连目标库时无法知道云端 last_fetched_at，全部按候选计。
        stats = {
          scanned: rows.length,
          inserted: 0,
          updated: 0,
          skipped: 0,
          childRows: 0,
        };
      } else {
        stats = await syncBatchWithRetry(targetPool, source, rows);
      }
      addTotals(stats);
      processed += rows.length;
      const last = rows[rows.length - 1];
      cursor = { lastFetchedAt: Number(last.last_fetched_at) || 0, id: Number(last.id) };
      state.lastFetchedAt = Math.max(state.lastFetchedAt, cursor.lastFetchedAt);
      if (!DRY) saveState(state);
      if (VERBOSE) {
        log(
          `批 ${totals.batches}: 扫描 ${stats.scanned} · 新增 ${stats.inserted} · 更新 ${stats.updated} · 跳过 ${stats.skipped} · 子表 ${stats.childRows}`,
        );
      }
      maybePrintProgress();
    }

    // id 兜底：只处理 last_fetched_at 落在回看窗外的「新 id」行。
    // 时间窗内的高 id 已经在 time pass 处理过；全部 id 到 maxIdAtStart 扫完后才推进 lastLocalId。
    if (timePassCompleted && (processed < LIMIT || LIMIT === 0)) {
      let afterId = state.lastLocalId;
      let idPassCompleted = true;
      while (LIMIT === 0 || processed < LIMIT) {
        const pageSize = LIMIT === 0 ? BATCH_SIZE : Math.min(BATCH_SIZE, LIMIT - processed);
        const rows = await fetchNewIdBatch(source, afterId, maxIdAtStart, runCutoff, pageSize);
        if (rows.length === 0) break;
        let stats;
        if (DRY) {
          stats = { scanned: rows.length, inserted: 0, updated: 0, skipped: 0, childRows: 0 };
        } else {
          stats = await syncBatchWithRetry(targetPool, source, rows);
        }
        addTotals(stats);
        processed += rows.length;
        afterId = Number(rows[rows.length - 1].id);
        state.lastLocalId = Math.max(state.lastLocalId, afterId);
        if (!DRY) saveState(state);
        maybePrintProgress();
        if (processed >= LIMIT && LIMIT > 0) {
          idPassCompleted = false;
          break;
        }
      }
      if (idPassCompleted && !DRY && afterId < maxIdAtStart) {
        // id 窗内剩余的行都已由 time pass 覆盖，水位推到本轮开始时的 MAX(id)。
        state.lastLocalId = Math.max(state.lastLocalId, maxIdAtStart);
        saveState(state);
      }
    }

    if (DRY) {
      log(`DRY 候选扫描 ${totals.scanned} 条（未连接目标库；未写库、未推水位）。`);
    } else {
      log(
        `完成 · 扫描 ${totals.scanned} · 新增 ${totals.inserted} · 更新 ${totals.updated} · ` +
          `跳过 ${totals.skipped} · 子表 ${totals.childRows} 行 · ${totals.batches} 批 · 耗时 ${fmtElapsed(Date.now() - startedAt)}`,
      );
      log(`水位 lastFetchedAt=${state.lastFetchedAt} lastLocalId=${state.lastLocalId}`);
      // 跨平台去重对账:新公告落库后收敛新增重复组 + 主行失效重选。
      // 失败只告警不影响搬运结果;幂等,下轮同步自动重试;输出落 notice-dedup.last.log。
      runDedupReconcile();
    }
  } finally {
    await source.end().catch(() => {});
    if (targetPool) await targetPool.end().catch(() => {});
  }
}

main().catch((err) => {
  const code = err && err.code ? err.code : "ERR";
  const batch = err && err.noticeSyncBatch ? `（批次 ${err.noticeSyncBatch} 已回滚，水位不越过该批）` : "";
  console.error(`[notice-sync] 失败 ${code}: ${String(err && err.message ? err.message : err).slice(0, 400)}${batch}`);
  process.exit(1);
});

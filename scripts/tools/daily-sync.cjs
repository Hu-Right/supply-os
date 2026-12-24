#!/usr/bin/env node
/**
 * 公告同步调度入口（2026-12-24 收口）
 *
 * 旧 `bid_notices` / `notice_public` 同步主干已退役：两张表在当前库已不存在，
 * 门户公告读侧全部切到 `notice` 主表；当前唯一公告搬运链路是
 * 采集器 staging → `notice-sync.cjs` → 云端 `notice`。
 *
 * 本脚本职责收窄为：按 SYNC_INTERVAL_MS 定时调用 `notice-sync.cjs`。
 * 旧 `--reconcile-dry` / `--no-reconcile` / `--prune-source-deleted` 等
 * bid_notices 对账开关随旧同步主干一并退役。
 *
 * 用法：
 *   node scripts/tools/daily-sync.cjs                # 常驻，按间隔调用 notice-sync
 *   node scripts/tools/daily-sync.cjs --once         # 只跑一轮
 *   node scripts/tools/daily-sync.cjs --once --dry-run  # 透传 --dry-run 给 notice-sync
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const NOTICE_SYNC = path.join(__dirname, "notice-sync.cjs");
const LOG_FILE = path.join(__dirname, "daily-sync.log");
const argv = process.argv.slice(2);
const once = argv.includes("--once");

function readEnvValue(name) {
  if (process.env[name] != null && String(process.env[name]).trim() !== "") {
    return String(process.env[name]).trim();
  }
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return "";
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(new RegExp(`^\\s*${name}\\s*=\\s*(.*)\\s*$`));
    if (!m) continue;
    return String(m[1] ?? "").trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

const intervalRaw = readEnvValue("SYNC_INTERVAL_MS");
const interval = Number(intervalRaw) > 0 ? Math.floor(Number(intervalRaw)) : 3_600_000;

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, line + "\n");
  } catch {
    // 日志落盘失败不影响同步
  }
}

let running = false;
function tick() {
  if (running) {
    log("上一轮 notice-sync 尚未结束，跳过本轮");
    return;
  }
  running = true;
  const startedAt = Date.now();
  try {
    // --once 是本调度器的控制参数，不传给 notice-sync；其余参数（--dry-run/--full/--limit...）透传。
    const forwarded = argv.filter((arg) => arg !== "--once");
    const res = spawnSync(process.execPath, [NOTICE_SYNC, ...forwarded], {
      cwd: ROOT,
      stdio: "inherit",
      env: process.env,
    });
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(`notice-sync 退出码 ${res.status ?? "unknown"}`);
    log(`notice-sync 完成（${Math.round((Date.now() - startedAt) / 1000)}s）`);
  } catch (err) {
    log(`notice-sync 失败: ${err && err.message ? err.message : String(err)}`);
    if (once) process.exitCode = 1;
  } finally {
    running = false;
  }
}

if (once) {
  tick();
} else {
  log(`公告同步调度已启动（间隔 ${interval / 1000}s；调度 notice-sync）`);
  tick();
  setInterval(tick, interval);
}

/**
 * 新公告双通道推送（百度主动推送 + IndexNow）
 *
 * @module scripts/tools/push-new-notices
 * @description 新公告落库后主动告知搜索引擎，把「发布→发现」延迟从爬虫顺
 *              sitemap 慢逛压到分钟级。双通道配额不对等，游标分开：
 *              - IndexNow：无配额限制 → 推全部新公告（indexnowLastId 全量前进）
 *              - 百度主动推送：每日配额很小（实测 remain≈10/天）→ 只推「最新
 *                切片」（baiduHigh 只上不下，NEWEST-first）；存量发现交给
 *                sitemap 与 IndexNow。谷底策略：每轮一批 5 条，配额耗尽的
 *                400 属预期，日志可见、游标不动、次日配额刷新后自动续推。
 *
 *              [2026-12-05 修复] 本脚本曾是**唯一**还把 `bid_notices.id` 当 URL id 的地方。
 *              2026-12-03 主表切 `notice` 后，URL 的 id 语义是 `notice.id`
 *              （proxy.ts 的存在性判定、SEO 详情页 findSeoNotice 同一口径），
 *              而本脚本仍用 `bid_notices n JOIN notice_public p` 取 id 拼 URL：
 *
 *                notice.id      1 … 833,290（bigint unsigned，自增）
 *                bid_notices.id 423 … 1,793,791,494（int，爬虫库主键）
 *
 *              两套 id 只有 423–833,290 区间「看起来都合法」，其余重叠即串号：
 *              - id > 833,290  → 推出去全是 404（实测 1793791494 生产返回 404）；
 *              - id 在重叠区  → 200 但指向**另一条公告**，等于把 A 页当 B 页推。
 *              两种都是给搜索引擎送负向信号，且不会被任何现有监控发现。
 *
 *              现在的口径：单表 `notice`，WHERE 与 `src/lib/services/seo/indexable.ts`
 *              的 `SITEMAP_NOTICE_WHERE` 逐字一致（含内容门槛），由
 *              `scripts/gates/check-seo-where-sync.ts` 机械校验——**手写同步约定已经
 *              失败过一次，不要再改回「靠人记住」**。
 *
 *              游标：runtime/seo/push-cursor.json（runtime 不进仓库、部署不清除）。
 *              首次运行 / `version` 不匹配时初始化为当前 MAX(notice.id) 且不推送
 *              ——存量不烧配额，也不会因为沿用旧 id 空间的游标而静默停摆。
 *
 * 用法：
 *   npx tsx --env-file=.env scripts/tools/push-new-notices.mts               # 两通道都跑（真推）
 *   npx tsx --env-file=.env scripts/tools/push-new-notices.mts --dry-run     # 只打印，不推送不改游标
 *   ... --channel=indexnow                                                   # 只跑 IndexNow（无配额，建议 10 分钟一次）
 *   ... --channel=baidu                                                      # 只跑百度（配额≈10/天，建议一天两次）
 *   ... --status                                                             # 打印一行 JSON 健康报告，异常时退出码 1
 *
 * 定时配置与告警见 docs/deploy/seo-push-cron.md。
 * 环境：BAIDU_PUSH_TOKEN（跑百度通道时必填）、SITE_URL（默认线上）、INDEXNOW_KEY（缺省用仓库内既有 key）、
 *      SEO_PUSH_ALERT_WEBHOOK / SEO_PUSH_ALERT_FORMAT（可选告警出口）、
 *      SEO_PUSH_MAX_SILENCE_MIN / SEO_PUSH_MAX_LAG_IDS（可选健康阈值）
 */
import mysql from "mysql2/promise";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

/**
 * 内容门槛（`notice` 别名 n）——必须与 `src/lib/services/seo/indexable.ts`
 * 的 `INDEXABLE_NOTICE_WHERE` 逐字一致（门禁 `check:seo-where-sync` 校验）。
 *
 * 为什么内联而不是 import：服务器 /root/supply-os 只有 standalone 产物与 scripts/，
 * 没有 src 树。代价是两份文本，所以必须有门禁，不能只靠注释提醒。
 */
const INDEXABLE_NOTICE_WHERE = `(
  (n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())
  AND n.country_code IS NOT NULL
  AND n.procurement_type IS NOT NULL
  AND CHAR_LENGTH(COALESCE(NULLIF(n.title_zh, ''), NULLIF(n.title_orig, ''))) >= 8
  AND CHAR_LENGTH(COALESCE(NULLIF(n.content_zh, ''), NULLIF(n.content_orig, ''))) >= 200
)`;

/**
 * sitemap 公告集合（`notice` 单表）——必须与 `indexable.ts` 的
 * `SITEMAP_NOTICE_WHERE` 逐字一致（同一门禁校验）。
 *
 * `entry_source = 2` 是「平台用户发布」，`rfq_status = 2` 是「已过审发布」：
 * 未过审的平台 RFQ 不得推给搜索引擎（与 sitemap 同一条规则）。
 */
const SITEMAP_NOTICE_WHERE = `(
  n.lifecycle = 1
  AND (n.entry_source <> 2 OR COALESCE(n.rfq_status, 0) = 2)
  AND ${INDEXABLE_NOTICE_WHERE}
)`;

const SITE = (process.env.SITE_URL ?? "https://osneosmart.com").replace(/\/$/, "");
const HOST = new URL(SITE).host;
const BAIDU_TOKEN = process.env.BAIDU_PUSH_TOKEN;
const INDEXNOW_KEY = process.env.INDEXNOW_KEY ?? "ef66632986ef4b3f937ca56330b837ff";
const CURSOR_PATH = "runtime/seo/push-cursor.json";
const SCAN_LIMIT = 1000; // IndexNow 单轮扫描上限（IndexNow 单次上限 1 万，远够）
const BAIDU_BATCH = 5; // 百度每轮推送数；每日配额 ≈10，两轮用完即止

/**
 * 游标版本：id 语义 = `notice.id`。
 * 1（或缺失）= 旧格式，id 属于 `bid_notices` 空间，与 `notice.id` 不可比 —— 必须作废重置，
 * 否则 `n.id > 1793791494` 永远查不到行，推送静默停摆且日志只说「无新公告」。
 */
const CURSOR_VERSION = 2;

/** 只打印不推送：用于部署前确认「要推哪些 URL」，不烧配额、不动游标 */
const DRY_RUN = process.argv.includes("--dry-run");

/** 只看健康：打印一行 JSON（供监控采集），不推送、不写文件 */
const STATUS = process.argv.includes("--status");

/**
 * 通道选择：IndexNow 无配额、百度每日配额≈10，两者的合理频率差一个数量级
 * （10 分钟 vs 一天两次），所以必须能分开跑，否则百度那边每轮都在撞配额 400。
 */
const CHANNEL = (() => {
  const raw = process.argv.find((a) => a.startsWith("--channel="))?.split("=")[1] ?? "both";
  return raw === "indexnow" || raw === "baidu" ? raw : "both";
})();

/** 健康阈值（可用环境变量覆盖，见 docs/deploy/seo-push-cron.md） */
const MAX_SILENCE_MIN = Number(process.env.SEO_PUSH_MAX_SILENCE_MIN ?? 60);
const MAX_LAG_IDS = Number(process.env.SEO_PUSH_MAX_LAG_IDS ?? 5000);

if (!DRY_RUN && !STATUS && CHANNEL !== "indexnow" && !BAIDU_TOKEN) {
  console.error("[push] 缺少 BAIDU_PUSH_TOKEN（资源平台 → 普通收录 → 推送接口）");
  process.exit(1);
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 1,
  connectTimeout: 10_000,
});

const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);

interface Cursor {
  version: number;
  indexnowLastId: number;
  baiduHigh: number;
  updatedAt: string;
  /**
   * 最后一次「真跑」时间（心跳）。即使本轮没有新公告也写 ——
   * 否则「管线停了」和「今天没新公告」在日志里长得一模一样（都是 exit 0 + 无输出）。
   */
  lastRunAt?: string;
}

/**
 * 读游标。返回 `stale=true` 表示文件存在但版本不匹配（旧 id 空间）——
 * 调用方必须按「首次运行」处理：重置到当前 MAX，不推送。
 */
function readCursor(): { cursor: Cursor | null; stale: boolean } {
  if (!existsSync(CURSOR_PATH)) return { cursor: null, stale: false };
  try {
    const raw = JSON.parse(readFileSync(CURSOR_PATH, "utf8")) as Partial<Cursor> & { lastId?: number };
    if (raw.version !== CURSOR_VERSION) return { cursor: null, stale: true };
    if (typeof raw.indexnowLastId === "number" && typeof raw.baiduHigh === "number") {
      return {
        cursor: {
          version: CURSOR_VERSION,
          indexnowLastId: raw.indexnowLastId,
          baiduHigh: raw.baiduHigh,
          updatedAt: raw.updatedAt ?? "",
          lastRunAt: raw.lastRunAt,
        },
        stale: false,
      };
    }
    return { cursor: null, stale: true };
  } catch {
    return { cursor: null, stale: true };
  }
}

function writeCursor(c: Omit<Cursor, "updatedAt" | "lastRunAt">): void {
  if (DRY_RUN) return; // dry-run 绝不改状态
  mkdirSync("runtime/seo", { recursive: true });
  const now = new Date().toISOString();
  writeFileSync(
    CURSOR_PATH,
    JSON.stringify({ ...c, version: CURSOR_VERSION, updatedAt: now, lastRunAt: now }),
  );
}

const toUrls = (ids: number[]) => ids.map((id) => `${SITE}/procurement/notice/${id}`);

/** 游标之后的合格公告 id（升序=IndexNow 全量增量；降序=百度最新切片） */
async function newIndexableIds(afterId: number, desc: boolean, limit: number): Promise<number[]> {
  const [rows] = await pool.query(
    `SELECT n.id
       FROM notice n
      WHERE n.id > ? AND ${SITEMAP_NOTICE_WHERE}
      ORDER BY n.id ${desc ? "DESC" : "ASC"}
      LIMIT ?`,
    [afterId, limit],
  );
  return (rows as Array<{ id: number }>).map((r) => Number(r.id));
}

/** 当前公告主键上限（游标初始化用；口径 = notice.id，与 URL 一致） */
async function maxNoticeId(): Promise<number> {
  const [rows] = await pool.query("SELECT COALESCE(MAX(id), 0) AS m FROM notice");
  return Number((rows as Array<{ m: number }>)[0].m);
}

/** IndexNow：无配额，全量新公告，失败不阻塞（游标仍前进，下轮补推靠 sitemap 兜底） */
async function pushIndexNow(ids: number[]): Promise<boolean> {
  if (DRY_RUN) {
    log(`IndexNow（dry-run）：将推送 ${ids.length} 条，样例 ${toUrls(ids.slice(0, 3)).join(" ")}`);
    return true;
  }
  try {
    const res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: HOST, key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: toUrls(ids) }),
    });
    const ok = res.status === 200 || res.status === 202;
    log(`IndexNow：HTTP ${res.status}（${ids.length} 条，${ok ? "已受理" : (await res.text()).slice(0, 120)}）`);
    return ok;
  } catch (err) {
    log(`IndexNow 失败（游标仍前进，sitemap 兜底）：${(err as Error).message}`);
    return false;
  }
}

/** 百度：text/plain 逐行 URL。返回 {done, pushed, maxId}；失败游标不动，次日配额刷新续推 */
async function pushBaidu(ids: number[]): Promise<{ done: boolean; pushed: number; maxId: number }> {
  if (ids.length === 0) return { done: true, pushed: 0, maxId: 0 };
  if (DRY_RUN) {
    log(`百度（dry-run）：将推送 ${ids.length} 条，样例 ${toUrls(ids.slice(0, 3)).join(" ")}`);
    return { done: true, pushed: ids.length, maxId: Math.max(...ids) };
  }
  try {
    const res = await fetch(`http://data.zz.baidu.com/urls?site=${SITE}&token=${BAIDU_TOKEN}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: toUrls(ids).join("\n"),
    });
    const text = await res.text();
    if (res.status === 200) {
      const j = JSON.parse(text) as { success?: number; remain?: number };
      log(`百度推送：HTTP 200 success=${j.success ?? 0} remain=${j.remain ?? "?"}（${ids.length} 条）`);
      return { done: true, pushed: ids.length, maxId: Math.max(...ids) };
    }
    log(`百度推送未受理：HTTP ${res.status} ${text.slice(0, 160)}（${ids.length} 条，游标不动，配额刷新后续推）`);
    return { done: false, pushed: 0, maxId: 0 };
  } catch (err) {
    log(`百度推送异常（游标不动）：${(err as Error).message}`);
    return { done: false, pushed: 0, maxId: 0 };
  }
}

/**
 * 健康检查（`--status`）：一行 JSON 交给监控采集，不健康时退出码 1。
 *
 * 为什么需要它：推送管线最危险的失效不是「脚本崩了」（那样 cron 会留下痕迹），
 * 而是**跑了但什么都没推**——旧版取数口径失配时正是这样：SELECT 成功、结果为空、
 * 日志一句「无新公告」、退出码 0，看起来和「今天真没新公告」一模一样。
 * 所以判据不能是「有没有报错」，而是：
 *   ① 心跳（lastRunAt）是否还在动 —— 抓「压根没跑」；
 *   ② 游标落后多少 —— 抓「跑了但选不出东西」。
 */
async function status(): Promise<void> {
  const { cursor, stale } = readCursor();
  const maxId = await maxNoticeId();
  const heartbeatMs = cursor?.lastRunAt ? Date.parse(cursor.lastRunAt) : 0;
  const heartbeatAgeMin = heartbeatMs ? Math.round((Date.now() - heartbeatMs) / 60_000) : null;
  const lagIds = cursor ? Math.max(0, maxId - cursor.indexnowLastId) : maxId;

  const problems: string[] = [];
  if (stale) problems.push("游标版本不匹配（旧 bid_notices id 空间），需真跑一次重置");
  else if (!cursor) problems.push("游标文件不存在：推送从未成功跑过");
  if (cursor && heartbeatAgeMin === null) problems.push("游标缺 lastRunAt（旧写入格式），需真跑一次");
  if (heartbeatAgeMin !== null && heartbeatAgeMin > MAX_SILENCE_MIN) {
    problems.push(`心跳已停 ${heartbeatAgeMin} 分钟（阈值 ${MAX_SILENCE_MIN}）`);
  }
  if (cursor && lagIds > MAX_LAG_IDS) {
    problems.push(`游标落后 ${lagIds} 个 id（阈值 ${MAX_LAG_IDS}）`);
  }

  const report = {
    ts: new Date().toISOString(),
    ok: problems.length === 0,
    channel: CHANNEL,
    maxNoticeId: maxId,
    cursorId: cursor?.indexnowLastId ?? null,
    lagIds,
    heartbeatAgeMin,
    problems,
  };
  console.log(JSON.stringify(report));
  if (problems.length > 0) {
    await alert(`[seo-push] 公告推送管线异常：${problems.join("；")}`);
    process.exitCode = 1;
  }
}

/**
 * 告警出口（可选）：设置 `SEO_PUSH_ALERT_WEBHOOK` 时 POST 一条文本消息。
 *
 * 默认按企业微信/钉钉机器人格式（`{msgtype:"text", text:{content}}`），
 * `SEO_PUSH_ALERT_FORMAT=slack` 时改发 `{text}`。未配置 webhook 时只写日志，
 * 由 cron 的 MAILTO 或日志采集负责（仓库内没有现成告警设施，不臆造）。
 */
async function alert(message: string): Promise<void> {
  const url = process.env.SEO_PUSH_ALERT_WEBHOOK;
  console.error(message);
  if (!url) return;
  const body =
    process.env.SEO_PUSH_ALERT_FORMAT === "slack"
      ? { text: message }
      : { msgtype: "text", text: { content: message } };
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    console.error(`[push] 告警发送失败（不影响主流程）：${(err as Error).message}`);
  }
}

async function main(): Promise<void> {
  if (STATUS) {
    await status();
    return;
  }

  const { cursor: loaded, stale } = readCursor();
  if (stale) {
    log("旧游标（bid_notices id 空间）已作废 —— 与 notice.id 不可比，重置后不回填存量");
  }

  const cursor = loaded;
  if (!cursor) {
    const maxId = await maxNoticeId();
    writeCursor({ version: CURSOR_VERSION, indexnowLastId: maxId, baiduHigh: maxId });
    log(
      `首次运行：游标初始化为 MAX(notice.id)=${maxId}，不回填存量（存量发现交给 sitemap）` +
        (DRY_RUN ? "［dry-run：未写游标］" : ""),
    );
    return;
  }

  log(`游标：indexnow=${cursor.indexnowLastId} baidu=${cursor.baiduHigh}（id 口径 = notice.id，通道 ${CHANNEL}）`);

  // ── IndexNow：无配额，全量增量 ──
  if (CHANNEL !== "baidu") {
    const inIds = await newIndexableIds(cursor.indexnowLastId, false, SCAN_LIMIT);
    if (inIds.length > 0) {
      await pushIndexNow(inIds);
      cursor.indexnowLastId = Math.max(...inIds);
      writeCursor(cursor);
      log(`IndexNow 游标 → ${cursor.indexnowLastId}${DRY_RUN ? "［dry-run：未写］" : ""}`);
    } else {
      log(`IndexNow：无新公告（游标 ${cursor.indexnowLastId}）`);
    }
  }

  // ── 百度：每日配额≈10，只推最新切片（baiduHigh 只上不下，配额耗尽即停，次日续推）──
  if (CHANNEL !== "indexnow") {
    const baiduIds = await newIndexableIds(cursor.baiduHigh, true, BAIDU_BATCH);
    if (baiduIds.length === 0) {
      log("百度：无待推切片");
    } else {
      if (DRY_RUN) baiduIds.reverse(); // 降序取的最新 N 条，打印时按升序更易读
      const r = await pushBaidu(baiduIds);
      if (r.done && r.pushed > 0) {
        cursor.baiduHigh = r.maxId;
        log(
          `百度游标 → ${cursor.baiduHigh}（剩余未推存量由 sitemap/IndexNow 兜底）` +
            (DRY_RUN ? "［dry-run：未写］" : ""),
        );
      }
    }
  }

  // 心跳：无论本轮有没有新公告都要落盘，否则「停了」与「没新公告」无法区分
  writeCursor(cursor);
}

main()
  .catch((err) => {
    console.error(`[push] FAIL: ${(err as Error).message}`);
    process.exit(1);
  })
  .finally(() => {
    void pool.end().catch(() => {});
  });

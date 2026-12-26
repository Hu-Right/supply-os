/**
 * Sitemap 快照构建与读取
 *
 * @module lib/services/seo/sitemap-snapshot
 *
 * @description 公告 sitemap 不再「每请求深 OFFSET 扫库」（实测单片 20–55 s，
 *              爬虫超时即丢片），改为：
 *
 *                定时任务（默认 4 小时）→ 生成 XML 快照写入 runtime/seo/sitemap/
 *                路由（/sitemap/{id}.xml）→ 只读文件，秒回
 *
 *              提交集合 = 「按国家配额」：从 `SITEMAP_NOTICE_WHERE` 的候选里，
 *              每个国家按 `SITEMAP_RANK_ORDER` 取前 `SEO_SITEMAP_PER_COUNTRY` 条
 *              （默认 30）。实测 3,209 条 / 单分片 / 窗口查询约 6.6 s，
 *              只适合定时构建，绝不进请求路径。决策背景见 ADR-0027。
 *
 *              生成用 ROW_NUMBER() 窗口函数（MySQL 8），一次取全量后按 5 万切片写盘；
 *              digest 由「条数 + 最大 id + 最大更新时间」算出，数据没变就不重写。
 */
import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  noticeLastmodExpr,
  resolveSitemapPerCountryLimit,
  SITEMAP_MAX_SHARDS,
  SITEMAP_NOTICE_WHERE,
  SITEMAP_RANK_ORDER,
  SITEMAP_SHARD_SIZE,
} from "./indexable";
import { renderUrlset, type SitemapEntry } from "./sitemap-xml";
import { SITE_URL } from "./site";

export interface SitemapManifest {
  generatedAt: string;
  digest: string;
  shardSize: number;
  noticeShards: number;
  counts: number[];
  total: number;
  /** 本次生成使用的「每国上限」，便于回溯口径变化 */
  perCountryLimit?: number;
}

interface NoticeRow extends RowDataPacket {
  id: number;
  lastmod: number | string | null;
}

const MANIFEST_FILE = "manifest.json";

/** 快照目录：默认 runtime/seo/sitemap（部署持久目录），可用 SEO_SITEMAP_DIR 覆盖 */
export function sitemapDir(): string {
  return process.env.SEO_SITEMAP_DIR || path.join(process.cwd(), "runtime", "seo", "sitemap");
}

function shardFile(id: number): string {
  return path.join(sitemapDir(), `${id}.xml`);
}

function isoOfEpoch(value: number | string | null): string | undefined {
  if (value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return new Date(n * 1000).toISOString();
}

/** 读一片快照；不存在返回 null（路由回退实时生成） */
export async function readSitemapShard(id: number): Promise<string | null> {
  try {
    return await readFile(shardFile(id), "utf8");
  } catch {
    return null;
  }
}

/** 读 manifest；不存在返回 null */
export async function readSitemapManifest(): Promise<SitemapManifest | null> {
  try {
    const raw = await readFile(path.join(sitemapDir(), MANIFEST_FILE), "utf8");
    return JSON.parse(raw) as SitemapManifest;
  } catch {
    return null;
  }
}

/**
 * 磁盘上**连续存在**的公告分片数（0 = 一片都没有）。
 *
 * @description 2026-12-04 新增，修一个正在烧抓取预算的缺陷：
 *
 *              2026-11-25 起 `/sitemap-index.xml` 在 manifest 缺失时回退到硬编码的
 *              `FALLBACK_NOTICE_SHARDS = 8`，而真实片数更少。线上实测索引在声明 8 片，
 *              其中 4..7 既无快照文件也无内容 —— 爬虫每抓一次都落进实时渲染的深查询，
 *              超时/503 被计入抓取失败，抓取预算被白白烧掉。
 *
 *              现在以磁盘为准：只返回连续存在的前缀 `0..n-1`。中间缺一片就截断。
 *              上限沿用 `SITEMAP_MAX_SHARDS`，防止历史残留的越界文件被纳入。
 */
export async function countExistingNoticeShards(): Promise<number> {
  let count = 0;
  for (let id = 0; id < SITEMAP_MAX_SHARDS; id += 1) {
    try {
      await access(shardFile(id));
    } catch {
      break;
    }
    count = id + 1;
  }
  return count;
}

/** 原子写文件（tmp → rename），避免路由读到半截 XML */
async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, content, "utf8");
  await rename(tmp, file);
}

/** 并发去重：冷启动时多片同时请求，只让一次窗口查询真正执行 */
let selectionInflight: Promise<NoticeRow[]> | null = null;

/**
 * 选出本次要提交的公告：每个国家按完整度取前 N 条。
 *
 * 窗口函数一次扫完候选集（实测 ~6.6 s / 18 万行）。**只能由定时构建或
 * 快照缺失时的兜底调用，禁止放进正常请求路径。**
 *
 * @param perCountryLimit 每国上限，缺省读 `SEO_SITEMAP_PER_COUNTRY`（默认 30）
 */
export async function selectSitemapNoticeRows(
  pool: Pool,
  perCountryLimit = resolveSitemapPerCountryLimit()
): Promise<NoticeRow[]> {
  if (selectionInflight) return selectionInflight;

  selectionInflight = (async () => {
    const [rows] = await pool.query<NoticeRow[]>(
      `SELECT t.id AS id, ${noticeLastmodExpr("t")} AS lastmod
         FROM (
           SELECT n.id AS id,
                  n.first_fetched_at AS first_fetched_at,
                  n.source_updated_at AS source_updated_at,
                  ROW_NUMBER() OVER (PARTITION BY n.country_code ORDER BY ${SITEMAP_RANK_ORDER}) AS rn
             FROM notice n
            WHERE ${SITEMAP_NOTICE_WHERE}
         ) t
        WHERE t.rn <= ?
        ORDER BY t.id DESC`,
      [perCountryLimit]
    );
    return rows;
  })();

  try {
    return await selectionInflight;
  } finally {
    selectionInflight = null;
  }
}

/** 由选定行算指纹：条数 + 最大 id + 最大 lastmod */
function digestOf(rows: NoticeRow[]): string {
  let maxId = 0;
  let maxLastmod = 0;
  for (const row of rows) {
    const id = Number(row.id);
    if (Number.isFinite(id) && id > maxId) maxId = id;
    const ts = Number(row.lastmod);
    if (Number.isFinite(ts) && ts > maxLastmod) maxLastmod = ts;
  }
  return createHash("md5").update(`${rows.length}|${maxId}|${maxLastmod}`).digest("hex");
}

/** 把条目按 5 万切片（导出供单测；纯函数） */
export function splitIntoShards(
  entries: SitemapEntry[],
  size = SITEMAP_SHARD_SIZE
): SitemapEntry[][] {
  if (entries.length === 0) return [];
  const shards: SitemapEntry[][] = [];
  for (let i = 0; i < entries.length; i += size) {
    shards.push(entries.slice(i, i + size));
  }
  return shards;
}

/**
 * 重建全部公告分片快照。
 *
 * - digest 未变且非 force → 直接跳过（不写盘）；
 * - 分片沿用 5 万上限，当前口径下通常只有 1 片；
 * - 任一片失败即抛出，已写好的分片保留（旧 manifest 不更新，路由继续读旧片）。
 */
export async function buildSitemapSnapshots(
  pool: Pool,
  options: { force?: boolean; log?: (msg: string) => void } = {}
): Promise<{ skipped: boolean; manifest: SitemapManifest }> {
  const log = options.log ?? ((m: string) => console.log(`[sitemap-snapshot] ${m}`));
  const perCountryLimit = resolveSitemapPerCountryLimit();
  await mkdir(sitemapDir(), { recursive: true });

  const startedAt = Date.now();
  const rows = await selectSitemapNoticeRows(pool, perCountryLimit);
  const digest = digestOf(rows);

  const previous = await readSitemapManifest();
  if (!options.force && previous?.digest === digest) {
    log(`digest 未变化（${digest.slice(0, 8)}），跳过重建，共 ${previous.total} 条`);
    return { skipped: true, manifest: previous };
  }

  const entries: SitemapEntry[] = rows.map((row) => ({
    loc: `${SITE_URL}/procurement/notice/${row.id}`,
    lastmod: isoOfEpoch(row.lastmod),
  }));

  const shards = splitIntoShards(entries);
  const counts: number[] = [];
  for (let shard = 0; shard < shards.length && shard < SITEMAP_MAX_SHARDS; shard += 1) {
    await writeAtomic(shardFile(shard), renderUrlset(shards[shard]));
    counts.push(shards[shard].length);
    log(`分片 ${shard} 写入 ${shards[shard].length} 条`);
  }

  const manifest: SitemapManifest = {
    generatedAt: new Date().toISOString(),
    digest,
    shardSize: SITEMAP_SHARD_SIZE,
    noticeShards: counts.length,
    counts,
    total: counts.reduce((sum, n) => sum + n, 0),
    perCountryLimit,
  };
  await writeAtomic(path.join(sitemapDir(), MANIFEST_FILE), JSON.stringify(manifest, null, 2));
  log(
    `完成：${manifest.noticeShards} 片 / ${manifest.total} 条（每国上限 ${perCountryLimit}），耗时 ${Date.now() - startedAt}ms`
  );
  return { skipped: false, manifest };
}

/**
 * 冷启动兜底：快照缺失时实时渲染一片（仅用于首次部署/文件丢失）。
 * 返回 null 表示查询失败（调用方返回 503，让爬虫稍后重试）。
 */
export async function renderLiveNoticeShard(pool: Pool, shard: number): Promise<string | null> {
  try {
    const rows = await selectSitemapNoticeRows(pool);
    const slice = rows.slice(shard * SITEMAP_SHARD_SIZE, (shard + 1) * SITEMAP_SHARD_SIZE);
    return renderUrlset(
      slice.map((row) => ({
        loc: `${SITE_URL}/procurement/notice/${row.id}`,
        lastmod: isoOfEpoch(row.lastmod),
      }))
    );
  } catch (err) {
    console.error("[sitemap-snapshot] 实时渲染失败:", (err as Error).message);
    return null;
  }
}

/**
 * 定时重建：启动 30 s 后预热一次，之后每 intervalMs 重建。
 * 返回停止函数（测试/关闭用）。定时器 unref，不阻塞进程退出。
 */
export function startSitemapSnapshotScheduler(
  pool: Pool,
  intervalMs = 4 * 60 * 60 * 1000
): () => void {
  let stopped = false;
  const run = async () => {
    if (stopped) return;
    try {
      await buildSitemapSnapshots(pool);
    } catch (err) {
      console.error("[sitemap-snapshot] 重建失败（保留旧快照）:", (err as Error).message);
    }
  };
  const warmup = setTimeout(() => void run(), 30_000);
  const timer = setInterval(() => void run(), intervalMs);
  warmup.unref?.();
  timer.unref?.();
  return () => {
    stopped = true;
    clearTimeout(warmup);
    clearInterval(timer);
  };
}

/**
 * 公采池统计
 * Notice pool statistics
 *
 * @module server/services/notice-search/stats
 * @description 首页规模条 / 采购列表规模条的六路 COUNT 统计（10 分钟内存缓存 + 请求级锁）。
 *
 *              2026-10-15 审计收刀：crm_notice_stats 预计算表管线（refreshNoticeStats/
 *              statsKeyFor/getStatsCount，warmup + 10 分钟定时器喂养、每轮 ~102 键逐键 upsert）
 *              在旧搜索管道退役后已无任何读取方——getNoticeStats 从不查统计表，直接 COUNT。
 *              整条管线与内存 count/featured/noticeType 缓存四件套一并删除；
 *              crm_notice_stats 表随 DDL 批次 DROP。
 *
 *              2026-12-03「切新主表 notice」：首页/采购列表统计从旧服务表 notice_public
 *              切到新主表 notice。active 走 (lifecycle, deadline_at) 索引；featured 读新列
 *              is_opportunity（旧商机结果 + 抽取确认的并集）；bridged 读 notice_ugt_label（任一标签码即视为已挂品目）；
 *              withOriginalDocs 读 notice_doc；今日新增改用 notice.first_fetched_at
 *              （已从 bid_notices.create_time 一次性回填）。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { NoticeStatsResult } from "./types";
import { CACHE_TTL_MEDIUM_MS } from "@/shared/constants/time";

// ── 统计缓存 + 请求级锁 ──
let noticeStatsCache: { data: NoticeStatsResult; expires: number } | null = null;
/** 请求级锁：防止并发请求同时触发多轮 6 查询，只允许一个请求计算，其余等待结果 */
let statsCalcPromise: Promise<NoticeStatsResult> | null = null;

/**
 * 主表「有效机会」谓词：公开可见 + 未过期。
 * 与 Meili 索引准入（NOTICE_SYNC_ADMISSION）一致：定向（visibility<>1）公告不算公开库存。
 * 首页/列表统计、热门品目计数与搜索侧使用同一组有效/过期边界。
 */
const NOTICE_ACTIVE = "(n.lifecycle = 1 AND n.visibility = 1 AND (n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP()))";

/** 取 COUNT 查询的唯一值（查询结果固定为 [{ total }]） */
function countOf(result: [unknown, unknown]): number {
  const rows = result[0] as RowDataPacket[] | undefined;
  return Number(rows?.[0]?.total || 0);
}

/** 获取公采池统计数据 — 六路查询并行执行 + 请求级锁，避免并发重复计算压垮数据库 */
export function getNoticeStats(pool: Pool): Promise<NoticeStatsResult> {
  // 缓存命中直接返回
  if (noticeStatsCache && noticeStatsCache.expires > Date.now()) {
    return Promise.resolve(noticeStatsCache.data);
  }
  // 已有计算在进行中，复用其 Promise（请求级锁）
  if (statsCalcPromise) return statsCalcPromise;

  statsCalcPromise = (async () => {
    try {
      const [
        totalResult,
        activeResult,
        bridgedResult,
        featuredResult,
        deadline30Result,
        docsResult,
        countryCountResult,
      ] = await Promise.all([
        // 1) 新表准入总量（total 指标；≠ 抓取总量，旧 bid_notices 1,232,491）
        pool.query("SELECT COUNT(*) AS total FROM notice"),
        // 2) 有效机会总量：新主表 notice + (lifecycle, deadline_at) 索引
        pool.query(`SELECT COUNT(*) AS total FROM notice n WHERE ${NOTICE_ACTIVE}`),
        // 3) 已挂品目码（bridged）：与 active 同一主表口径，bridgeGap = active - bridged
        pool.query(
          `SELECT COUNT(*) AS total FROM notice n
            WHERE ${NOTICE_ACTIVE}
              AND EXISTS (SELECT 1 FROM notice_ugt_label c WHERE c.notice_id = n.id)`,
        ),
        // 4) 精选/商机集合：新主表 is_opportunity（旧商机结果 + 抽取确认的并集）
        pool.query(
          `SELECT COUNT(*) AS total FROM notice n
            WHERE n.is_opportunity = 1
              AND ${NOTICE_ACTIVE}`,
        ),
        // 5) 未来 30 天截止：新主表 idx_deadline 范围扫描
        pool.query(
          `SELECT COUNT(*) AS total FROM notice n
            WHERE n.deadline_at > UNIX_TIMESTAMP()
              AND n.deadline_at <= UNIX_TIMESTAMP() + 30 * 86400`,
        ),
        // 6) 含原始文件：notice_doc 子表（与旧 has_attachments 生成列同集）
        pool.query(
          `SELECT COUNT(*) AS total FROM notice n
            WHERE ${NOTICE_ACTIVE}
              AND EXISTS (SELECT 1 FROM notice_doc d WHERE d.notice_id = n.id)`,
        ),
        // 7) 覆盖国家/地区数：新主表 country_code（ISO2 主国家口径）
        pool.query(
          `SELECT COUNT(DISTINCT n.country_code) AS total FROM notice n
            WHERE n.country_code IS NOT NULL AND n.country_code <> ''
              AND ${NOTICE_ACTIVE}`,
        ),
      ]);

      const active = countOf(activeResult);
      const bridged = countOf(bridgedResult);
      const data: NoticeStatsResult = {
        total: countOf(totalResult),
        active,
        bridged,
        featured: countOf(featuredResult),
        bridgeGap: active - bridged,
        deadlineIn30d: countOf(deadline30Result),
        withOriginalDocs: countOf(docsResult),
        countryCount: countOf(countryCountResult),
      };
      noticeStatsCache = { data, expires: Date.now() + CACHE_TTL_MEDIUM_MS };
      return data;
    } finally {
      statsCalcPromise = null;
    }
  })();

  return statsCalcPromise;
}

/** 首页首屏只需要 active + countryCount：跳过 total/bridged/featured/docs 等重查询。 */
export interface HomeNoticeStats {
  active: number;
  countryCount: number;
}

export async function getHomeNoticeStats(pool: Pool): Promise<HomeNoticeStats> {
  if (noticeStatsCache && noticeStatsCache.expires > Date.now()) {
    return { active: noticeStatsCache.data.active, countryCount: noticeStatsCache.data.countryCount };
  }
  const [activeResult, countryCountResult] = await Promise.all([
    pool.query(`SELECT COUNT(*) AS total FROM notice n WHERE ${NOTICE_ACTIVE}`),
    pool.query(
      `SELECT COUNT(DISTINCT n.country_code) AS total FROM notice n
        WHERE n.country_code IS NOT NULL AND n.country_code <> ''
          AND ${NOTICE_ACTIVE}`,
    ),
  ]);
  return { active: countOf(activeResult), countryCount: countOf(countryCountResult) };
}

/** 清除统计缓存（测试辅助） */
export function clearStatsCache(): void {
  noticeStatsCache = null;
  statsCalcPromise = null;
}

// ── 今日/昨日同期新增公告数（首页数字墙 + /api/notices/stats 共用）──

/** 北京时间偏移量（毫秒） */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 计算北京时间某日 00:00 的 Unix 时间戳（秒）
 * 主表 first_fetched_at 存储的是 Unix 时间戳（秒），每日切分点为北京时间自然日 00:00
 */
function beijingDateToUnix(dateStr: string, hour: number): number {
  const d = new Date(`${dateStr}T${String(hour).padStart(2, "0")}:00:00+08:00`);
  return Math.floor(d.getTime() / 1000);
}

/** 获取北京时间日期字符串 YYYY-MM-DD */
function getBeijingDate(): string {
  const now = new Date(Date.now() + BEIJING_OFFSET_MS);
  return now.toISOString().slice(0, 10);
}

/** 获取偏移天数的北京时间日期字符串 */
function getBeijingDateOffset(daysOffset: number): string {
  const now = new Date(Date.now() + BEIJING_OFFSET_MS);
  now.setDate(now.getDate() + daysOffset);
  return now.toISOString().slice(0, 10);
}

/**
 * 今日新增 + 昨日同期新增（基于 first_fetched_at Unix 时间戳，北京时间自然日 00:00 切分，
 * 24:00 归零重开；昨日取与今日已流逝等长的同期窗口，保证环比在一天内任意时刻可比）。
 *
 * 2026-10 从 /api/notices/stats 路由内联 SQL 下沉：首页服务端直出（ISR）与路由
 * 必须走同一份口径，不得长出第二套切窗算法。查询失败直接抛给调用方，
 * 由调用方决定降级值（路由维持历史行为：失败时置 0）。
 *
 * 2026-12-03：切新主表 notice，first_fetched_at 已从 bid_notices.create_time 回填，
 * 与旧「今日新增」口径一致。
 *
 * 2026-12-09：口径统一为「首次入库时刻」。当前两个写入方写 now()：
 *   - 采集器 data_collection/pipeline/projection.py（本就是采集时刻）
 *   - procurement/projection.ts（原为发布时间，现改为 now，发布时间仍走 published_at）
 *   - 旧 notice-public/ingest-mapping.ts 已随旧门户 ingest 一并退役
 * 因此本函数不需要任何改动，也不得再为兼容历史而改读别的列。
 * 历史行的 first_fetched_at 仍是旧口径（源站时间），无法还原，不做回填。
 */
export async function getNoticeDailyNew(pool: Pool): Promise<{ todayNew: number; yesterdayNew: number }> {
  const todayStr = getBeijingDate();
  const todayStart = beijingDateToUnix(todayStr, 0);                    // 今天 00:00
  const todayEnd = beijingDateToUnix(getBeijingDateOffset(1), 0);       // 明天 00:00（今日 24:00）
  const elapsedSec = Math.max(0, Math.floor(Date.now() / 1000) - todayStart);
  const yesterdayStart = beijingDateToUnix(getBeijingDateOffset(-1), 0); // 昨天 00:00
  const yesterdayEnd = yesterdayStart + elapsedSec;                      // 昨天 same time

  const [todayResult, yesterdayResult] = await Promise.all([
    pool.query(
      "SELECT COUNT(*) AS total FROM notice WHERE first_fetched_at >= ? AND first_fetched_at < ?",
      [todayStart, todayEnd]
    ),
    pool.query(
      "SELECT COUNT(*) AS total FROM notice WHERE first_fetched_at >= ? AND first_fetched_at < ?",
      [yesterdayStart, yesterdayEnd]
    ),
  ]);
  // pool.query 返回 [rows, fields]，取 rows[0].total
  return {
    todayNew: Number((todayResult[0] as RowDataPacket[])?.[0]?.total || 0),
    yesterdayNew: Number((yesterdayResult[0] as RowDataPacket[])?.[0]?.total || 0),
  };
}

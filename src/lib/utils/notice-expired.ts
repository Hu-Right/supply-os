import { RFQ_STATUS } from "@/shared/constants/procurement";
/**
 * 公告过期判定统一常量
 * Unified notice expiry constants
 *
 * @module server/utils/notice-expired
 * @description 全系统唯一的"有效公告"SQL 口径定义。
 *              所有查询路径（搜索、推荐、行业匹配、统计、翻译）必须引用本模块常量，
 *              禁止在业务代码中硬编码 is_expired / deadline_ts / deadline_sec 判定表达式。
 *
 *              设计原则：
 *              - 唯一事实源：deadline_sec 生成列（基于 deadline_ts 自动计算）
 *              - deadline_sec = 0 表示无截止日期（永不过期），含 deadline_ts IS NULL 和 deadline_ts = 0
 *              - deadline_sec >= UNIX_TIMESTAMP(NOW()) 表示未过期
 *              - 不依赖 is_expired 字段（由外部管道批量设置，可能滞后于实际截止时间）
 *
 *              [修复 030-b] 原条件仅检查 deadline_ts IS NULL，遗漏了 deadline_ts = 0（NOT NULL
 *              但值为 0）的 ~10,849 条记录。这些记录在宽表/Meilisearch 侧被正确视为"无截止
 *              日期"（deadline_sec = 0），但主表条件将其排除，导致不同排序返回不同 total。
 *              统一改为基于 deadline_sec = 0 判定，与宽表/Meilisearch 口径完全对齐。
 *
 *              别名约定：
 *              - ACTIVE_NOTICE_WHERE  使用 n. 别名（bid_notices n）
 *              - ACTIVE_OPP_WHERE     使用 o. 别名（bid_opportunities o）
 *              - ACTIVE_NOTICE_WHERE_NO_ALIAS 无别名（统计表 / 子查询）
 *              - MEILI_ACTIVE_FILTER  Meilisearch 索引侧等价 filter
 *
 *              管线清退口径（2026-11-13 新增）：STABLE_EXPIRED_WHERE / isStablyExpired
 *              定义「过期超过清退余量（7 天）才退出构建管线」——查询侧严格 now、构建侧
 *              留余量，两者刻意不同，见下方常量处注释。服务表准入/宽表 ghost/Meili 残留
 *              清理三处共用本口径，禁止在业务代码另写过期表达式。
 */

/** deadline_sec 列引用（带 n. 表别名），用于 ORDER BY / SELECT / 表达式拼接 */
export const DEADLINE_SEC_EXPR = "n.deadline_sec";

/**
 * 平台用户 RFQ 未发布排除片段（n. 别名）
 *
 * 语义：仅爬虫/外部数据（entry_source <> 'platform'）或已发布（rfq_status = 'published'）
 *       的平台 RFQ 允许进入公开搜索/SEO/sitemap/推荐/统计。
 *       平台用户发布的 RFQ 在通过审核前（draft / pending_review）不得对外可见。
 *       注意：rfq_status 对爬虫历史行为 NULL，用 IFNULL 兜底。
 */
export const PLATFORM_PUBLISHED_ONLY = `(n.entry_source <> 'platform' OR IFNULL(n.rfq_status, '') = ${JSON.stringify(RFQ_STATUS.PUBLISHED)})`;

/** 同上，无表别名版本（单表查询） */
export const PLATFORM_PUBLISHED_ONLY_NO_ALIAS =
  `(entry_source <> 'platform' OR IFNULL(rfq_status, '') = ${JSON.stringify(RFQ_STATUS.PUBLISHED)})`;

/**
 * 可投公告 WHERE 片段（n. 别名）—— 对外 API 的默认口径
 *
 * 与 ACTIVE_NOTICE_WHERE 的区别：
 * - ACTIVE_NOTICE_WHERE 是「站内展示」口径：没有截止日（deadline_sec=0）也算未过期；
 * - 本常量是「对外可投」口径：只认 notice_deadline 里 state=known、type=bid、
 *   且 effective_ts 落在未来 12 个月内的记录。
 *
 * 背景：源库把「无截止日」「框架/注册制结束日」「年份笔误（2050/2206/2225…）」
 * 和「一次性投标截止日」混在 deadline 字符串里；主表 deadline_ts 不能直接对外。
 * 语义分类结果在 notice_deadline（notice_pk 关联），主表原值保留。
 *
 * 适用表：bid_notices（别名 n）+ notice_deadline（别名 d）
 * 注意：本常量依赖 notice_deadline 表；调用方需保证该表已迁移（baseline）。
 */
export const ACTIONABLE_NOTICE_WHERE =
  `EXISTS (
     SELECT 1 FROM notice_deadline d
      WHERE d.notice_pk = n.id
        AND d.deadline_state = 'known'
        AND d.deadline_type = 'bid'
        AND d.effective_ts > UNIX_TIMESTAMP(NOW())
        AND d.effective_ts <= UNIX_TIMESTAMP(NOW()) + 31536000
   ) AND ` +
  PLATFORM_PUBLISHED_ONLY;

/**
 * 有效公告 WHERE 片段（n. 别名）—— MySQL 查询主口径
 *
 * 语义：无截止日期（deadline_sec = 0 → 永不过期，含 deadline_ts IS NULL 和 deadline_ts = 0）
 *       或截止日期未到（deadline_sec >= 当前时间戳）
 *
 * [修复 030-b] 原条件 `deadline_ts IS NULL` 遗漏 deadline_ts=0 的 ~10,849 条记录，
 * 改为 `deadline_sec = 0` 与宽表/Meilisearch 口径完全对齐。
 *
 * [修复 2026-11-14] deadline_sec 生成列对 deadline_ts=NULL **原样传播 NULL**（不会变 0），
 * 030-b 声称"含 deadline_ts IS NULL"的语义实际未生效——NULL 行被 `= 0 OR >= now` 全部漏掉
 * （实测曾漏 35,432 行）。补 `IS NULL` 分支：无截止/未解析截止 = 永不过期，与宽表
 * （物化时 NULL→0）真正对齐。存量 NULL 已于同日在主表与源爬虫库双向归零，本分支为
 * 防御层（防爬虫未来写入新 NULL 复发）。
 *
 * 适用表：bid_notices（别名 n）
 */
export const ACTIVE_NOTICE_WHERE =
  "(n.deadline_sec IS NULL OR n.deadline_sec = 0 OR n.deadline_sec >= UNIX_TIMESTAMP(NOW())) AND " +
  PLATFORM_PUBLISHED_ONLY;

/**
 * 有效公告 WHERE 片段（o. 别名）—— 用于 bid_opportunities 表
 *
 * 适用表：bid_opportunities（别名 o）
 */
export const ACTIVE_OPP_WHERE =
  "(o.deadline_sec = 0 OR o.deadline_sec >= UNIX_TIMESTAMP(NOW()))";

/**
 * 有效公告 WHERE 片段（无表别名）—— 用于统计表或表别名不同的场景
 *
 * 适用场景：crm_notice_stats 刷新、getNoticeStats 等
 */
export const ACTIVE_NOTICE_WHERE_NO_ALIAS =
  "(deadline_sec IS NULL OR deadline_sec = 0 OR deadline_sec >= UNIX_TIMESTAMP(NOW())) AND " +
  PLATFORM_PUBLISHED_ONLY_NO_ALIAS;

/**
 * Meilisearch 索引侧等价 filter
 *
 * 与 MySQL 侧 ACTIVE_NOTICE_WHERE 语义一致（零映射后字段名 = 服务表原生名）：
 * - deadline_ts = 0 → 文档约定「无截止日期」（对应服务表 NULL，永不过期）
 * - deadline_ts >= 当前时间戳 → 未过期
 */
export const MEILI_ACTIVE_FILTER =
  "(deadline_ts = 0 OR deadline_ts >= {now})";

// ── 管线清退口径（2026-11-13 用户拍板：构建时摘除，物理归档退为二期备选）──────────
//
// 背景：服务表/宽表/Meili 索引三层全程背全部过期行（云库普查 93.5 万行中过期 61.7 万、
// 占 66%），「过期不可搜」只在查询侧由 ACTIVE_* / MEILI_ACTIVE_FILTER 实现，构建管线
// 从不摘除——宽表构建与全量同步因此被死数据拖慢。本组常量定义「过期到什么程度才退出
// 构建管线」：与查询侧口径刻意不同（查询侧用严格 now，构建侧留清退余量）。
//
// 余量的意义：源站延期改期、爬虫抓取滞后、截止时间解析误差都在窗口内自愈——过期未满
// 余量的行照常构建（留在服务表/宽表/索引，查询侧依旧不可见），满余量才被 ghost 链清退。
// 行被清退后若源站延期复活：主表行从未移动，update_time 变新 → 服务表 missing 分支
// 重选重建 → 宽表存在性对账回补 → Meili 级联。数据零丢失，主表始终不动。

/** 清退余量（秒）：过期超过该时长才退出构建管线（7 天；2026-12-04 由 30 天收紧，30 天时索引多囤 22 万条已过期公告） */
export const PIPELINE_EXPIRY_GRACE_SECONDS = 7 * 24 * 60 * 60;

/**
 * 稳定过期谓词（n. 别名）—— 构建管线清退口径
 *
 * 语义：有真实截止时间（deadline_sec > 0）且已过期超过清退余量。
 * deadline_sec = 0（无截止）永不算稳定过期；未来截止同理。
 *
 * 适用表：bid_notices（别名 n）；与 ACTIVE_NOTICE_WHERE 同字段同判据，仅边界加余量。
 */
export const STABLE_EXPIRED_WHERE =
  `(n.deadline_sec > 0 AND n.deadline_sec < UNIX_TIMESTAMP(NOW()) - ${PIPELINE_EXPIRY_GRACE_SECONDS})`;

/** 同上，无表别名版（子查询/无别名场景） */
export const STABLE_EXPIRED_WHERE_NO_ALIAS =
  `(deadline_sec > 0 AND deadline_sec < UNIX_TIMESTAMP(NOW()) - ${PIPELINE_EXPIRY_GRACE_SECONDS})`;

/**
 * 服务表口径的稳定过期谓词（`notice_public.deadline_ts`，NULL 表示无截止）。
 *
 * 与主表口径的差别只在「无截止」的表示：主表是 `deadline_sec = 0`，服务表是 NULL。
 * 宽表退役后 Meili 同步/检索读服务表，必须用这一版，否则 NULL 参与比较会把
 * 「长期有效」的公告静默排除。
 */
export const STABLE_EXPIRED_WHERE_PUBLIC =
  `(deadline_ts IS NOT NULL AND deadline_ts > 0 AND deadline_ts < UNIX_TIMESTAMP(NOW()) - ${PIPELINE_EXPIRY_GRACE_SECONDS})`;

/**
 * JS 侧稳定过期判定（与 STABLE_EXPIRED_WHERE 同口径，构建单行镜像用）。
 * @param deadlineSec 主表 deadline_sec（生成列；mysql2 可能回字符串，内部 Number 化）
 * @param nowSec 当前 UTC 秒，测试可注入；默认 Date.now()
 */
export function isStablyExpired(
  deadlineSec: number | string | null | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  const v = Number(deadlineSec ?? 0);
  if (!Number.isFinite(v) || v <= 0) return false;
  return v < nowSec - PIPELINE_EXPIRY_GRACE_SECONDS;
}

/**
 * 将日期字符串按北京时间（UTC+8）解析为 Unix 时间戳
 *
 * 导出供 Meilisearch filter 构建与 MySQL 降级路径复用，确保两条路径时区一致。
 * 原定义于 meilisearch/search.ts，迁移至此以消除对已删除模块的依赖。
 */
export function toBeijingUnixTs(dateStr: string, time: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm, ss] = time.split(":").map(Number);
  return Math.floor(new Date(Date.UTC(y, m - 1, d, hh - 8, mm, ss)).getTime() / 1000);
}

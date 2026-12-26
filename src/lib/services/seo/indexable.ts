/**
 * 可索引公告口径（GEO/SEO 单一事实源）
 *
 * @module lib/services/seo/indexable
 * @description 决定「哪些公告值得被搜索引擎/AI 收录并写进 sitemap」。
 *
 *              2026-12-03 切新主表 notice：sitemap 输出的 URL 必须与 SEO 详情页同一个 id
 *              语义（`notice.id`）。此前 sitemap 用旧服务表 `notice_pk`、详情页也已改用
 *              `notice.id`，两套 id 在同一 URL 形态上撞车 → 已收录链接 404/串号。本模块与
 *              `lib/services/notice-v2/seo` 同批切换，禁止只改一处。
 *
 *              口径（n. 别名 = notice）：
 *                1) 未过期：deadline_at 为 NULL/0（无截止，永不过期）或 >= now；
 *                2) 平台 RFQ 未过审不提交：entry_source=2(platform) 且 rfq_status≠2(published)；
 *                3) 内容门槛：必须有国别 + 标题 ≥8 字 + 正文（中文摘要优先）≥200 字。
 *
 *              为什么需要内容门槛：sitemap 只提交可引用子集 —— 全量提交薄页会稀释整站
 *              质量分，翻译队列也按同一集合控制成本。
 *
 *              口径一旦改动，sitemap 分片数、翻译队列、周报会同时变化，所以只允许在这里改，
 *              禁止业务代码另写一套 WHERE。
 *
 *              注：旧服务表口径（content_level<>'empty' 等）随 notice_public 退役一并移除；
 *              实测新集合 172,968 条 vs 旧 173,118 条（差 150 条），不影响分片上限。
 */

/** sitemap 单片 URL 上限（协议上限 5 万） */
export const SITEMAP_SHARD_SIZE = 50_000;
/** 分片数硬上限（indexable 集合异常增长时防止无限写盘） */
export const SITEMAP_MAX_SHARDS = 12;

/**
 * 内容门槛（notice 别名 n）。
 *
 * [2026-11-25 放宽原口径] 曾要求 `content_level IN ('substantive','thin')`，把 5.5 万条
 * 正文完整的公告挡在 sitemap 外；实测 `content_level='echo'` 且正文 ≥200 字的 55,652 条
 * 抽样都是真实采购描述。新主表不再存 content_level 派生列，只保留长度门槛。
 *
 * 不引入 TRIM/REPLACE 之类的 longtext 逐行函数——那会让 38 万行的统计/生成查询被服务端掐断。
 */
export const INDEXABLE_NOTICE_WHERE = `(
  (n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())
  AND n.country_code IS NOT NULL
  AND n.procurement_type IS NOT NULL
  AND CHAR_LENGTH(COALESCE(NULLIF(n.title_zh, ''), NULLIF(n.title_orig, ''))) >= 8
  AND CHAR_LENGTH(COALESCE(NULLIF(n.content_zh, ''), NULLIF(n.content_orig, ''))) >= 200
)`;

/**
 * sitemap 公告查询的基础 WHERE（单表 `notice n`）。
 *
 * `entry_source=2(platform)` 且 `rfq_status<>2(published)` 的排除项对应旧的
 * `PLATFORM_PUBLISHED_ONLY`：平台用户未过审的 RFQ 不得提交给搜索引擎。
 *
 * 注意：本常量**不再决定最终提交集合**。最终集合由「按国家配额」在
 * `sitemap-snapshot.ts` 的 `selectSitemapNoticeRows()` 里从本集合中截取，
 * 每个国家最多 `SITEMAP_PER_COUNTRY_LIMIT` 条。理由见 ADR-0027。
 */
export const SITEMAP_NOTICE_WHERE = `(
  n.lifecycle = 1
  AND (n.entry_source <> 2 OR COALESCE(n.rfq_status, 0) = 2)
  AND ${INDEXABLE_NOTICE_WHERE}
)`;

/**
 * 每个国家向 sitemap 提交的公告上限（默认 30，可用 `SEO_SITEMAP_PER_COUNTRY` 覆盖）。
 *
 * [2026-12-04] 为什么按国家配额，而不是全局条数上限：
 *   线上百度索引量 3 条、抓取频次 5–50 次/天，而 sitemap 提交 15 万条 → 约 8,400 天
 *   才能爬完一遍，是负反馈。但单纯「取全站最新 N 条」会把提交集合压成大国的排序结果，
 *   小国一个 URL 都没有；而商业模式要求主要市场都有可被发现的长尾入口。
 *   实测（2026-12-04）：169 个国家过内容门槛，每国 30 条 → 共 3,209 条，
 *   单分片、约 64 天可抓完；每国 50 条 → 4,854 条。
 *
 *   为什么不用 `is_opportunity = 1` 收紧（曾试过，已废弃）：
 *   该标记严重偏向保加利亚/南非/拉脱维亚等来源，美国 10,464 条在招里只有 2 条商机、
 *   墨西哥 1,129 条里只有 1 条，收紧后会变成「小国精选」，与目标市场完全错位。
 */
export const SITEMAP_PER_COUNTRY_LIMIT_DEFAULT = 30;

/** 配额上限保护：防止配置失误把集合放大回全量 */
const SITEMAP_PER_COUNTRY_LIMIT_MAX = 500;

/** 解析 `SEO_SITEMAP_PER_COUNTRY`：非法值回落默认，超上限截断 */
export function resolveSitemapPerCountryLimit(raw = process.env.SEO_SITEMAP_PER_COUNTRY): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return SITEMAP_PER_COUNTRY_LIMIT_DEFAULT;
  return Math.min(Math.floor(n), SITEMAP_PER_COUNTRY_LIMIT_MAX);
}

/**
 * 同国候选取舍排序：先看信息完整度，再看正文长度，最后按 id 新。
 *
 * 用于 `ROW_NUMBER() OVER (PARTITION BY country_code ORDER BY ...)`。
 * 排序项不能套外层括号（MySQL 语法错误），各项自带 DESC。
 */
export const SITEMAP_RANK_ORDER = `(CASE WHEN n.amount_value IS NOT NULL AND n.amount_value <> '' THEN 1 ELSE 0 END) DESC,
  CHAR_LENGTH(COALESCE(NULLIF(n.content_zh, ''), n.content_orig)) DESC,
  n.id DESC`;

/**
 * lastmod 唯一口径：首次入库 / 源站声明的有效修改时间 / 已应用的公告变更 三者取最大。
 *
 * 不再取 `last_fetched_at`：它是例行重抓水位，不是内容修改时间（同一公告两天内可被
 * 重抓多次，原文和译文都没变）。若继续使用，会让 sitemap 和页面 dateModified 每次
 * 抓取都声称“刚更新”，误导搜索引擎的新鲜度判断。
 *
 * `source_updated_at` 实测混有晚于当前时间的脏值（把截止时间写成了更新时间），
 * 因此只接受 2000-01-01 以后且不晚于当前时刻的值；其余回退到 first_fetched_at。
 * `notice_revision.applied_at` 是站内已应用的补遗/澄清/更正记录，也属于真实内容变化。
 * 首次入库时间用于没有源站修改声明的公告：它在首次上架时确定，之后例行重抓不再变化。
 */
const SANE_TS = (col: string) =>
  `CASE WHEN COALESCE(${col}, 0) BETWEEN 946684800 AND 4102444800 THEN ${col} ELSE 0 END`;

/**
 * 同一个 lastmod 口径的别名版：供派生表外层对最终入选行求值，避免对全部候选公告
 * 都执行 notice_revision 相关子查询。别名由代码控制，不接受外部输入。
 */
export function noticeLastmodExpr(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`invalid SQL alias: ${alias}`);
  return `GREATEST(
    COALESCE(${SANE_TS(`${alias}.first_fetched_at`)}, 0),
    COALESCE(
      CASE WHEN ${alias}.source_updated_at BETWEEN 946684800 AND UNIX_TIMESTAMP()
           THEN ${alias}.source_updated_at ELSE 0 END,
      0
    ),
    COALESCE((
      SELECT MAX(
        CASE WHEN r.applied_at BETWEEN 946684800 AND UNIX_TIMESTAMP()
             THEN r.applied_at ELSE 0 END
      )
        FROM notice_revision r
       WHERE r.notice_id = ${alias}.id
    ), 0)
  )`;
}

/** 默认别名 n：页面详情查询与口径测试使用。 */
export const NOTICE_LASTMOD_EXPR = noticeLastmodExpr("n");

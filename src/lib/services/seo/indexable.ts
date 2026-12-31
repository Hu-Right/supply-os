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
 * sitemap 公告查询的 WHERE（单表 `notice n`）。
 *
 * `entry_source=2(platform)` 且 `rfq_status<>2(published)` 的排除项对应旧的
 * `PLATFORM_PUBLISHED_ONLY`：平台用户未过审的 RFQ 不得提交给搜索引擎。
 *
 * 2026-12-31 口径切换：只提交「抽取确认的商机」——
 *   `n.is_opportunity = 1 AND n.active_extract_id IS NOT NULL`
 * 并同时通过内容门槛；不再按国家配额截取（ADR-0088，取代 ADR-0027 的配额部分）。
 *
 * 背景：2026-12-31 已把「旧商机标记、无抽取确认」的 3,560 条 `is_opportunity` 清零，
 * 现在 `is_opportunity=1` 的均是抽取确认的商机（567 条全量，当前过门槛约 274 条）。
 */
export const SITEMAP_NOTICE_WHERE = `(
  n.lifecycle = 1
  AND n.is_opportunity = 1
  AND n.active_extract_id IS NOT NULL
  AND (n.entry_source <> 2 OR COALESCE(n.rfq_status, 0) = 2)
  AND ${INDEXABLE_NOTICE_WHERE}
)`;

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

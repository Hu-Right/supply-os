/**
 * 首页热门话题聚合（国家 / 品目大类，带有效公告计数）
 * Homepage hot topics aggregation with active-notice counts
 *
 * @module server/services/notice-search/hot-topics
 * @description 规划 §5.1 内容模块 + §7.3 数量 SEO 的数据源：热门国家、热门品目大类
 *              均展示真实结果数。10 分钟内存缓存，国家计数复用 getNoticeCountries 既有缓存。
 *
 *              2026-10-11 backbone 化（为什么必须改）：旧的「热门行业」读的是旧字典
 *              `旧品类字典表` 的 level=1 行 —— 那是 A..J **十个字母容器**，而首页文案
 *              与点进去的筛选都是 32 品目大类（一个容器最多跨 14 个大类，行业墙那批实测过
 *              「同容器不同大类可见内容完全一样」）。名与实差 3.2 倍粒度，用户点进去筛出
 *              的东西和标签说的不是一回事。
 *              按 32 个骨架 L1 行 × 公告节点码的**包含**关系聚合。
 *              2026-12-03 切新主表：聚合源从宽表 `backbone_path` 改为公告品目码子表；
 *              2026-12-22 再切 `notice_ugt_label`（L1 多标签，一行=一公告×一 L1 码，
 *              只取 level=1 AND is_primary=1）；`JOIN c.code = b.code` 即包含关系，
 *              与旧口径同集（active 39,247）。不再读 notice_public。
 *              2026-10-15 G 码退役：大类身份 = L1 树码本身，`code` 直接取骨架 L1 行码，
 *              展示名随 SQL 带出 `name_zh`（树是名称唯一事实源，不再有 locale 键第二口径）。
 *              为什么是「包含」而不是「链顶」：backbone_path 升序全存祖先，取第一个码就是
 *              取该公告的最小大类，一条挂 2 个以上大类的公告只会被数一次（temp/probe92：
 *              有效公告 83,136 条里 5,272 条跨大类，占 6.3%）。实测两口径 TOP8 既差数又差序：
 *              UGT-04 链顶 5,763 / 包含 6,654（少 13.4%），UGT-04 与 UGT-05 直接换位。
 *              标称值必须是点进去的兑现值 —— 与检索侧大类谓词（filter-builder 的
 *              nodeMysqlWhere / nodeMeiliFilter）落在同一条包含关系上，才不会再长出两套数。
 *
 *              一并删除的：`旧品类码` 字段（旧 level=2 码 TOP8）。前端从不读它（useHotTopics 的
 *              类型里没有、两个组件都没用），但它是首页聚合里第三条全表 FIND_IN_SET ——
 *              删字段就是删一次无收益的开销，而不是「先留着」。
 *
 *              有效公告谓词按主表 notice 的公开索引准入：lifecycle=1、visibility=1、
 *              无截止或未到截止时间。与 stats.ts 的公开库存统计同口径；字面内联
 *              仅为满足静态安全扫描对 SQL 模板插值/动态语句的拦截，两处必须同步修改。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { getNoticeCountries } from "./countries";
import { CACHE_TTL_MEDIUM_MS } from "@/shared/constants/time";

const HOT_TOPICS_TTL_MS = CACHE_TTL_MEDIUM_MS;
const HOT_TOPICS_LIMIT = 8;
/** 品目目录页要展示全部骨架 L1，不能与首页 TOP8 共用截断后的结果。 */
const INDUSTRY_DIRECTORY_LIMIT = 32;

/** 热门品目大类：code = 骨架 L1 节点码（前端拼筛选链接），nameZh = 树名（展示唯一事实源） */
export interface HotGroupItem {
  code: string;
  nameZh: string;
  count: number;
}

export interface HotTopics {
  countries: Array<{ country: string; count: number }>;
  industries: HotGroupItem[];
}

let hotTopicsCache: { data: HotTopics; expires: number } | null = null;
let industryDirectoryCache: { data: HotGroupItem[]; expires: number } | null = null;

interface CountRow extends RowDataPacket {
  code: string;
  name_zh: string;
  cnt: number;
}

/**
 * 热门品目大类 TOP8（按有效公告数降序）。
 * 导出是为了让单测能直接盯住 SQL 的取数口径（读哪张表、哪一列、什么关系）——
 * 这块一旦有人改回旧字典或改回链顶，运行期不报错、界面也照样有数，只是数的是另一套东西。
 *
 * 成本实测（temp/probe92、probe93、probe94，生产库 606,198 行 / 有效有链 83,136 行）：
 * - 本条（包含口径）：3.3s；
 * - 先派生表收窄再 FIND_IN_SET：8.1s（优化器具表后更慢，不要照抄那种写法）；
 * - 扫列 + 应用侧聚合：7.7s（3.8MB 单列的传输把开销全压到了网络上）；
 * - 链顶口径：0.85s —— 便宜但少 13.4%，且 TOP8 换位（已否决，理由见文件头）。
 * 3.3s 落在两层 10 分钟缓存（本模块内存缓存 + 路由 HTTP 缓存）之后，每个进程每 10 分钟
 * 最多付一次，换的是「标称 = 兑现」这一条，不是一次首页请求里跑 32 条 SQL。
 */
/**
 * 热门品目大类聚合 SQL（limit 可调；口径与常量 HOT_TOP_GROUPS_SQL 完全一致）。
 * 单独导出函数是为了让 SEO 品目落地页能一次取全 32 个大类，
 * 而不必把同一段「包含口径」SQL 在别处再抄一份。
 */
export function hotTopGroupsSql(limit: number): string {
  const n = Math.min(Math.max(Math.floor(limit) || 1, 1), 64);
  return `
  SELECT b.code AS code, b.name_zh, COUNT(*) AS cnt
  FROM commodity_backbone b
  JOIN notice_ugt_label c ON c.code = b.code AND c.level = 1 AND c.is_primary = 1
  JOIN notice n ON n.id = c.notice_id
  WHERE b.level = 1 AND b.status = 1
    AND n.lifecycle = 1
    AND n.visibility = 1
    AND (n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())
  GROUP BY b.code, b.name_zh
  ORDER BY cnt DESC
  LIMIT ${n}`;
}

export const HOT_TOP_GROUPS_SQL = hotTopGroupsSql(HOT_TOPICS_LIMIT);

/** 按有效公告数取品目大类 TOP N（包含口径，标称数 = 点进去的兑现数） */
// 2026-12-22 L1 切新口径：notice_ugt_label（L1 多标签，一行=一公告×一 L1 码，包含口径不变）
export async function listTopGroups(pool: Pool, limit = HOT_TOPICS_LIMIT): Promise<HotGroupItem[]> {
  const [rows] = await pool.query(hotTopGroupsSql(limit));
  return (rows as CountRow[]).map((r) => ({
    code: String(r.code || ""),
    nameZh: String(r.name_zh || ""),
    count: Number(r.cnt) || 0,
  }));
}

/**
 * 全部骨架 L1（品目目录页用），与热门品目共用同一份 10 分钟进程缓存。
 *
 * 失败不写缓存：DB 抖动时的拒绝必须在下次请求重试，不能被当成「0 个品目」。
 */
export async function getCachedIndustryGroups(pool: Pool): Promise<HotGroupItem[]> {
  if (industryDirectoryCache && industryDirectoryCache.expires > Date.now()) {
    return industryDirectoryCache.data;
  }
  const data = await listTopGroups(pool, INDUSTRY_DIRECTORY_LIMIT);
  industryDirectoryCache = { data, expires: Date.now() + HOT_TOPICS_TTL_MS };
  return data;
}

/** 读取热门话题聚合（10 分钟 TTL，过期惰性重建；国家计数复用国家缓存） */
export async function getHotTopics(pool: Pool): Promise<HotTopics> {
  if (hotTopicsCache && hotTopicsCache.expires > Date.now()) return hotTopicsCache.data;
  const [countryList, allGroups] = await Promise.all([
    getNoticeCountries(pool),
    getCachedIndustryGroups(pool),
  ]);
  const data: HotTopics = {
    countries: countryList.slice(0, HOT_TOPICS_LIMIT),
    industries: allGroups.slice(0, HOT_TOPICS_LIMIT),
  };
  hotTopicsCache = { data, expires: Date.now() + HOT_TOPICS_TTL_MS };
  return data;
}

/** 清除缓存（测试辅助） */
export function clearHotTopicsCache(): void {
  hotTopicsCache = null;
  industryDirectoryCache = null;
}

/**
 * 精选公告逻辑
 * Featured Notice Logic
 *
 * @module server/services/notices/featured
 * @description 合格机会查询、标题相似度校验；is_featured 刷新已随旧主表退役。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { LRUCache } from "lru-cache";
import { qualifiedOppWhere } from "../../utils/notice-qualified";
import { CACHE_TTL_MEDIUM_MS } from "@/shared/constants/time";

// ── 精选池判定（T-A1，本地差异 #14：A.2）──
// 合格机会口径已下沉至 utils/notice-qualified（repos 与 services 共用，避免反向依赖），
// 本文件重导出以兼容既有消费方，口径仍为单一事实源。
export { qualifiedOppWhere };

// ── 标题相似度校验（reference 撞号防御）──
// 全球招标编号体系不统一，同一 reference 可能被多个不相关项目复用（如菲律宾农业部/公共工程部
// 各自独立编号恰好相同）。reference 路径匹配到机会后，必须比对标题关键词重合度，
// 相似度低于阈值则视为撞号污染，跳过该匹配避免详情页内容错位。
// Jaccard 相似度：词集合交集 / 并集，阈值 0.3 经验值（同项目标题通常 ≥0.6，不相关项目通常 <0.1）
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "for", "in", "on", "at", "to", "and", "or", "with", "under",
]);
function tokenizeTitle(title: string): Set<string> {
  return new Set(
    String(title || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s\u00C0-\u024F\u4E00-\u9FFF]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  );
}
function titleSimilarity(a: string, b: string): number {
  const tokensA = tokenizeTitle(a);
  const tokensB = tokenizeTitle(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const w of tokensA) if (tokensB.has(w)) intersection++;
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

// ── 合格机会查询进程内缓存 ──
// 详情端点与翻译端点对同一公告反复调用 findQualifiedOpportunityForNotice（一次并发往返的 1-3 条
// 候选查询）。合格机会结果短期内不变，10 分钟 TTL 缓存消除重复查询；未命中（null）同样缓存，
// 避免无合格机会的公告反复走候选查询。
/** 公告标识字段（调用方传入的行子集，字段可能缺失；索引签名兼容 RowDataPacket 调用方） */
interface NoticeIdentity {
  /** 公告内部主键（bid_notices.id / notice_public.notice_pk 同域） */
  id?: number | string;
  /** notice_public 行的主键列名；与 id 等价，/detail 直接透传宽表行时用它参与缓存键 */
  notice_pk?: number | string;
  converted_opp_id?: number | string | null;
  notice_id?: string | number;
  reference?: string;
  title?: string;
  [key: string]: unknown;
}

const oppCache = new LRUCache<string, { row: RowDataPacket | null }>({
  max: 500,
  ttl: CACHE_TTL_MEDIUM_MS,
});

export async function findQualifiedOpportunityForNotice(dbPool: Pool, notice: NoticeIdentity) {
  // [2026-10-30 缓存键修复] 旧实现只认 `id`，而 /api/notices/[id]/detail 直接把
  // notice_public 宽表行传进来（主键列名是 notice_pk，没有 id）⇒ cacheKey 恒为空串、
  // 缓存形同虚设，每次打开详情都要重跑候选查询（本仓 dev 库经 SSH 隧道，单次往返抖动期 1-2s）。
  // 宽表行与 bid_notices 主键同域（BB7），notice_pk 与 id 等价，两者都接受。
  const noticePk = notice?.id ?? notice?.notice_pk;
  // 无主键的载荷（如测试夹具/最小占位对象）无法稳定标识公告：跳过缓存直查
  const cacheKey = noticePk != null
    ? `${noticePk}:${notice.converted_opp_id || 0}:${notice.notice_id || ""}`
    : "";
  if (cacheKey) {
    const cached = oppCache.get(cacheKey);
    if (cached !== undefined) return cached.row;
  }
  const result = await queryQualifiedOpportunity(dbPool, notice);
  if (cacheKey) oppCache.set(cacheKey, { row: result });
  return result;
}

async function queryQualifiedOpportunity(dbPool: Pool, notice: NoticeIdentity) {
  // 列清单与机会表精简轮同步（2026-10-12）：thresholds / difficulty 与迁移 088 的 17 个国际采购列
  // 已从库里退役，不得再出现在这里（列不存在会直接报错，而非静默变 null）。
  // 待删列名唯一事实源：scripts/tools/opp-slim-plan.mjs。
  const fields = `
    id, source_notice_id, source_url, title, reference, notice_type, registration_level,
    agency, agency_full, country, beneficiary_countries, published_date, deadline, deadline_ts,
    deadline_timezone, estimated_value, description, description_cn, description_other,
    bid_overview, supplier_conditions,
    eligibility, technical_hurdles, industry,
    contacts, documents, external_links, ai_products, ai_analysis, status, priority,
    audit_status, review_status, is_qualified
  `;
  const qualifiedWhere = qualifiedOppWhere();
  const convertedId = Number(notice.converted_opp_id || 0);
  const noticeId = notice.notice_id ? String(notice.notice_id) : "";
  const reference = notice.reference ? String(notice.reference) : "";

  // [2026-10-30 详情首屏往返压缩] 旧实现一次只发一条候选查询、空命中再发下一条：
  // 高延迟链路上，为「无合格机会」这种最常见结果要付 2-3 次串行往返。
  // 三条候选路互不依赖 ⇒ 并发发出，按原优先级（converted → notice_id → reference）取第一个命中；
  // 命中优先级与逐条串行的旧实现等价，只是把 2-3 次串行往返压成 1 次。
  const fetchRows = async (sql: string, params: unknown[]): Promise<RowDataPacket[]> => {
    const [rows] = await dbPool.query<RowDataPacket[]>(sql, params);
    return rows;
  };
  const [convertedRows, noticeIdRows, referenceRows] = await Promise.all([
    convertedId > 0
      ? fetchRows(
          `SELECT ${fields} FROM bid_opportunities WHERE id = ? AND ${qualifiedWhere} LIMIT 1`,
          [convertedId],
        )
      : Promise.resolve([] as RowDataPacket[]),
    noticeId
      ? fetchRows(
          `SELECT ${fields} FROM bid_opportunities WHERE source_notice_id = ? AND ${qualifiedWhere}
            ORDER BY is_qualified DESC, id DESC LIMIT 1`,
          [noticeId],
        )
      : Promise.resolve([] as RowDataPacket[]),
    reference
      ? fetchRows(
          `SELECT ${fields} FROM bid_opportunities WHERE reference = ? AND ${qualifiedWhere}
            ORDER BY is_qualified DESC, id DESC`,
          [reference],
        )
      : Promise.resolve([] as RowDataPacket[]),
  ]);

  if (convertedRows[0]) return convertedRows[0];
  if (noticeIdRows[0]) return noticeIdRows[0];
  // [reference 撞号防御 2026-07-31] 全球招标编号体系不统一，同一 reference 可能对应多个不相关项目。
  // 不 LIMIT 1，遍历所有候选机会，用标题相似度过滤撞号污染；
  // 相似度低于阈值（Jaccard < 0.3）则跳过，避免详情页被不相关机会数据覆盖。
  for (const opp of referenceRows) {
    if (titleSimilarity(String(notice.title ?? ""), String(opp.title ?? "")) >= 0.3) return opp;
  }

  return null;
}


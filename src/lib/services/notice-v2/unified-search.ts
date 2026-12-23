/**
 * 统一搜索 —— 新 Meili 索引 + notice 主表（仅返回 notice 字段）
 *
 * @module lib/services/notice-v2/unified-search
 * @description 接口契约是 NoticeCardDto；不再返回 notice_public 的旧列名/旧空列。
 *              页面需要的旧展示字段由客户端适配层转换。
 *
 *              Meili 索引设置被旧配置覆盖 / 重建期间，自动落 MySQL 兜底，
 *              保证 /procurement 与 /api/notices/unified-search 不 500。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { UnifiedSearchParams, UnifiedSearchResult } from "../search-orchestrator/types";
import type { NoticeCardDto } from "@/types/notice-api";
import { getClient, initMeilisearch, tryRecover, getIndexName } from "../meilisearch/client";
import { countAnyUnion, extractAnyQueryTerms, searchAnyHitIds } from "./any-match";
import { parseAdvancedQuery } from "@/shared/utils/advanced-syntax";
import { normalizeNoticeType, type NoticeTypeStdCode } from "@/shared/constants/notice-type";
import { parseNoticeIdQuery } from "./notice-id-query";
import { foldIds } from "./dedup";

const OLD_TO_NEW: Record<string, number> = {
  ITB: 1,
  RESTRICTED: 2,
  RFQ: 3,
  RFP: 4,
  RFI: 5,
  EOI: 6,
  PQ: 7,
  QUAL_SYSTEM: 7,
  COMPETITIVE: 8,
  NEGOTIATED: 8,
  DIALOGUE: 8,
  DIRECT_CONTRACTING: 9,
  IC: 9,
  FRAMEWORK: 10,
  AUCTION: 11,
  DESIGN_CONTEST: 12,
  OTHER: 13,
};

const CARD_SELECT = `
  n.id AS id,
  n.source_notice_id AS sourceNoticeId,
  n.buyer_reference AS buyerReference,
  n.title_orig AS titleOrig,
  n.title_zh AS titleZh,
  n.merged_into_notice_id AS mergedIntoNoticeId,
  n.procurement_type AS procurementType,
  n.country_code AS countryCode,
  n.buyer_name_raw AS buyerNameRaw,
  n.buyer_name_zh AS buyerNameZh,
  n.amount_value AS amountValue,
  n.amount_currency AS amountCurrency,
  n.deadline_at AS deadlineAt,
  n.deadline_precision AS deadlinePrecision,
  n.deadline_state AS deadlineState,
  n.deadline_type AS deadlineType,
  n.deadline_timezone AS deadlineTimezone,
  n.timezone_source AS timezoneSource,
  n.published_at AS publishedAt,
  n.is_opportunity AS isOpportunity,
  COALESCE(pl.name_cn, pl.name_zh, pl.code) AS platformName,
  (SELECT JSON_ARRAYAGG(JSON_OBJECT('name', d.name, 'url', d.source_url, 'type', d.mime))
     FROM notice_doc d WHERE d.notice_id = n.id) AS attachments,
  n.contacts AS contacts
`;

function dateToEpoch(s: string, endOfDay = false): number | undefined {
  if (!s) return undefined;
  const ms = new Date(`${s}T${endOfDay ? "23:59:59" : "00:00:00"}+08:00`).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

function parseAttachments(v: unknown): Array<{ name?: string; url?: string; type?: string }> {
  const arr = Array.isArray(v)
    ? v
    : typeof v === "string" && v.trim()
      ? (() => {
          try {
            const x = JSON.parse(v);
            return Array.isArray(x) ? x : [];
          } catch {
            return [];
          }
        })()
      : [];
  return arr as Array<{ name?: string; url?: string; type?: string }>;
}

function mapCardRow(row: RowDataPacket): NoticeCardDto {
  const r = row as Record<string, unknown>;
  return {
    id: Number(r.id),
    sourceNoticeId: String(r.sourceNoticeId || ""),
    buyerReference: r.buyerReference == null ? null : String(r.buyerReference),
    titleOrig: String(r.titleOrig || ""),
    titleZh: r.titleZh == null ? null : String(r.titleZh),
    mergedIntoNoticeId: r.mergedIntoNoticeId == null ? null : Number(r.mergedIntoNoticeId),
    procurementType: Number(r.procurementType) || 0,
    countryCode: r.countryCode == null ? null : String(r.countryCode),
    buyerNameRaw: r.buyerNameRaw == null ? null : String(r.buyerNameRaw),
    buyerNameZh: r.buyerNameZh == null ? null : String(r.buyerNameZh),
    amountValue: r.amountValue == null ? null : String(r.amountValue),
    amountCurrency: r.amountCurrency == null ? null : String(r.amountCurrency),
    deadlineAt: r.deadlineAt == null ? null : Number(r.deadlineAt),
    deadlinePrecision: Number(r.deadlinePrecision) || 0,
    deadlineState: Number(r.deadlineState) || 0,
    deadlineType: Number(r.deadlineType) || 0,
    deadlineTimezone: r.deadlineTimezone == null ? null : String(r.deadlineTimezone),
    timezoneSource: Number(r.timezoneSource) || 0,
    publishedAt: r.publishedAt == null ? null : Number(r.publishedAt),
    isOpportunity: Boolean(r.isOpportunity),
    platformName: r.platformName == null ? null : String(r.platformName),
    attachments: parseAttachments(r.attachments),
    contacts: r.contacts ?? null,
  };
}

/**
 * 跨平台去重折叠:把命中 id 里的「从行」(merged_into_notice_id 非空)替换为其主行,
 * 同页去重并保持原有排序位置。检索召回不受影响(从行文档保持可搜),只有展示被折叠。
 * 主行若不在本页命中里,也会被拉进来(回表 IN 列表包含主行 id)。
 */
async function foldMergedNoticeIds(pool: Pool, ids: number[]): Promise<number[]> {
  if (ids.length === 0) return ids;
  const ph = ids.map(() => "?").join(",");
  const [rows] = (await pool.query(
    `SELECT id, merged_into_notice_id AS m FROM notice WHERE id IN (${ph})`,
    ids,
  )) as [RowDataPacket[], unknown];
  return foldIds(
    (rows as Array<{ id: number; m: number | null }>).map((r) => ({
      id: Number(r.id),
      m: r.m == null ? null : Number(r.m),
    })),
    ids,
  );
}

/**
 * 校验 `country` 入参：**只接受 ISO2 码**，其余一律视为非法（返回 null）。
 *
 * 历史：[2026-12-05 之前] 这里 `p.country.toUpperCase().slice(0, 2)` 拿前两位当国家码，
 * 于是 `"South Korea"` → "SO"（索马里）——线上实测 `?country=South Korea` 返回 42 条
 * 索马里公告。随后改为「名字 → 码」的两级解析，作为老链接的兼容层。
 *
 * [2026-12-05 收口] 兼容层已删除：国家筛选全链路（下拉框、URL、sitemap、canonical）
 * 统一使用 ISO2 码，名字只存在于展示层。带国家名的老链接现在返回空结果，
 * 而不是被悄悄解析成某个国家——宁可空，也不猜。
 */
export function resolveCountryCode(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim();
  return /^[A-Za-z]{2}$/.test(s) ? s.toUpperCase() : null;
}

function buildFilter(p: UnifiedSearchParams): string | null {
  const now = Math.floor(Date.now() / 1000);
  const f: string[] = ["lifecycle = 1", `(has_deadline = 0 OR deadline_at >= ${now})`];

  if (p.country) {
    const code = resolveCountryCode(p.country);
    if (!code) return null;
    f.push(`country_code = ${JSON.stringify(code)}`);
  }
  if (p.noticeType) {
    const std = normalizeNoticeType(p.noticeType) as NoticeTypeStdCode;
    const type = OLD_TO_NEW[std];
    if (!type) return null;
    f.push(`procurement_type = ${type}`);
  }
  if (p.featuredOnly) f.push("is_opportunity = 1");
  if (Number.isFinite(p.budgetMin)) f.push(`amount_value >= ${Number(p.budgetMin)}`);
  if (Number.isFinite(p.budgetMax)) f.push(`amount_value <= ${Number(p.budgetMax)}`);
  const from = dateToEpoch(p.deadlineFrom);
  const to = dateToEpoch(p.deadlineTo, true);
  if (from != null) f.push(`deadline_at >= ${from}`);
  if (to != null) f.push(`deadline_at <= ${to}`);
  if (p.deadlineWithinDays)
    f.push(`deadline_at >= ${now} AND deadline_at <= ${now + p.deadlineWithinDays * 86400}`);
  if (p.commodityPath) f.push(`item_codes = ${JSON.stringify(p.commodityPath)}`);
  if (p.wall) {
    if (p.wall.nodes.length === 0) return null;
    f.push(`item_codes IN ${JSON.stringify(p.wall.nodes)}`);
  }
  return f.join(" AND ");
}

function buildSort(p: UnifiedSearchParams): string[] {
  if (p.sort === "deadline") return ["has_deadline:desc", "deadline_at:asc"];
  if (p.sort === "deadline_farthest") return ["has_deadline:desc", "deadline_at:desc"];
  return ["id:desc"];
}

/** 按 id 批量取卡片 DTO（保持传入顺序）；收藏列表等复用 */
export async function getNoticeCardsByIds(pool: Pool, ids: number[]): Promise<NoticeCardDto[]> {
  if (ids.length === 0) return [];
  const ph = ids.map(() => "?").join(",");
  const [rows] = (await pool.query(
    `SELECT ${CARD_SELECT}
       FROM notice n
       LEFT JOIN platform pl ON pl.id = n.platform_id
      WHERE n.id IN (${ph})
      ORDER BY FIELD(n.id, ${ph})`,
    [...ids, ...ids]
  )) as [RowDataPacket[], unknown];
  return rows.map(mapCardRow);
}

/**
 * 站内公告编号精确点查的结果信封（总数恒为 1；第 2 页起不重复给条目）。
 * 可见性 / 行业墙 / 国家 / 类型 / 截止等筛选口径由 findNoticeCardByExactId 的 SQL 承担。
 */
function exactIdResult(hit: NoticeCardDto, p: UnifiedSearchParams): UnifiedSearchResult {
  return {
    items: (p.page === 1 ? [hit] : []) as unknown as Record<string, unknown>[],
    total: 1,
    page: p.page,
    pageSize: p.pageSize,
    fallback: "none",
  };
}

export async function searchUnifiedV2(
  pool: Pool,
  p: UnifiedSearchParams
): Promise<UnifiedSearchResult> {
  // 编号搜索只认站内主键 notice.id：纯数字（可带 #）一律走精确点查，
  // 命中与否都不再落到 source_notice_id / buyer_reference / 标题的数字匹配。
  // 点查仍服从当前筛选/可见性/行业墙（与关键词搜索同一份 SQL WHERE）。
  const exactId = parseNoticeIdQuery(p.q);
  if (exactId !== null) {
    try {
      const hit = await findNoticeCardByExactId(pool, p, exactId);
      if (hit) return exactIdResult(hit, p);
      return { items: [], total: 0, page: p.page, pageSize: p.pageSize, fallback: "none" };
    } catch (err) {
      console.warn("[unified-search] 站内编号点查失败:", (err as Error).message);
      return { items: [], total: 0, page: p.page, pageSize: p.pageSize, fallback: "none" };
    }
  }

  return searchUnifiedKeywords(pool, p);
}

async function searchUnifiedKeywords(
  pool: Pool,
  p: UnifiedSearchParams
): Promise<UnifiedSearchResult> {
  const filter = buildFilter(p);
  if (filter === null) {
    return { items: [], total: 0, page: p.page, pageSize: p.pageSize, fallback: "none" };
  }

  try {
    const client = getClient() ?? initMeilisearch();
    if (!client) throw new Error("MEILI_UNAVAILABLE");
    if (!(await tryRecover())) throw new Error("MEILI_UNHEALTHY");

    // match_mode=any：Meili 没有 OR，拆成「每词一次检索」再合并。
    // 命中页走 federated multi-search（排序/去重由 Meili 合并），总数走容斥计数。
    const anyTerms = p.matchMode === "any" ? extractAnyQueryTerms(p.q) : null;
    if (anyTerms && anyTerms.terms.length > 1) {
      const indexUid = getIndexName();
      const [unionTotal, ids] = await Promise.all([
        countAnyUnion(client, indexUid, anyTerms.terms, anyTerms.excludes, filter),
        searchAnyHitIds(
          client,
          indexUid,
          anyTerms.terms,
          anyTerms.excludes,
          filter,
          buildSort(p),
          p.page,
          p.pageSize,
        ),
      ]);
      const total = Math.max(unionTotal, ids.length);
      if (ids.length === 0) {
        return { items: [], total, page: p.page, pageSize: p.pageSize, fallback: "none" };
      }
      const items = await getNoticeCardsByIds(pool, ids);
      return {
        items: items as unknown as Record<string, unknown>[],
        total,
        page: p.page,
        pageSize: p.pageSize,
        fallback: "none",
      };
    }

    const res = await client.index(getIndexName()).search(p.q || "", {
      filter,
      sort: buildSort(p),
      limit: p.pageSize,
      offset: (p.page - 1) * p.pageSize,
      attributesToRetrieve: ["id"],
      // 「全部匹配」必须显式 all：Meili 默认 matchingStrategy=last（最后一个词可缺省），
      // 不写会把「medical supply」查成「medical 必须、supply 可选」，和 UI 的 AND 语义不符。
      matchingStrategy: "all",
    });

    const ids = (res.hits as Array<{ id?: number | string }>)
      .map((h) => Number(h.id))
      .filter((id) => Number.isFinite(id) && id > 0);
    const total = Number(res.estimatedTotalHits ?? 0);
    if (ids.length === 0) {
      return { items: [], total, page: p.page, pageSize: p.pageSize, fallback: "none" };
    }

    // 跨平台去重折叠(2026-12-18):从行(merged_into_notice_id 非空)的检索召回保留,
    // 展示时替换为其主行并同页去重——英文词命中的 TED 从行 → 展示 BOAMP/TenderNed 主行。
    const idsForCards = await foldMergedNoticeIds(pool, ids);

    const ph = idsForCards.map(() => "?").join(",");
    const [rows] = (await pool.query(
      `SELECT ${CARD_SELECT}
         FROM notice n
         LEFT JOIN platform pl ON pl.id = n.platform_id
        WHERE n.id IN (${ph})
        ORDER BY FIELD(n.id, ${ph})`,
      [...idsForCards, ...idsForCards]
    )) as [RowDataPacket[], unknown];

    const items = rows.map(mapCardRow);
    return {
      items: items as unknown as Record<string, unknown>[],
      total,
      page: p.page,
      pageSize: p.pageSize,
      fallback: "none",
    };
  } catch (err) {
    console.warn("[unified-search] Meili 检索失败，落 MySQL 兜底:", (err as Error).message);
    return searchUnifiedSql(pool, p);
  }
}

interface SqlWhereParts {
  clauses: string[];
  params: unknown[];
}

/**
 * 组装 MySQL 侧「公开可见 + 全部筛选条件」的 WHERE 片段。
 *
 * 统一搜索的 MySQL 兜底与站内编号精确点查共用这一份，避免两条 SQL 的可见性/筛选口径漂移。
 * 返回 null 表示条件本身不可能命中（非法国家码 / 未知采购类型 / 空行业墙）。
 */
function buildSqlWhere(p: UnifiedSearchParams, now: number): SqlWhereParts | null {
  // [2026-12-03 切 notice 主表] `has_deadline` 只是 Meili 文档里的派生字段
  // （buildSyncDocFromNotice 由 deadline_at 现算），主表没有这一列；兜底 SQL 只能
  // 直接用 deadline_at 判「无截止」（0/NULL = 永不过期）。
  // visibility = 1 与 Meili 索引准入（NOTICE_SYNC_ADMISSION）同口径：定向公告不进公开搜索。
  // 跨平台去重：MySQL 兜底路径直接排除从行（Meili 主路径的从行在组装层折叠，召回保留）。
  const clauses: string[] = [
    "n.lifecycle = 1",
    "n.visibility = 1",
    "n.merged_into_notice_id IS NULL",
    "(n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= ?)",
  ];
  const params: unknown[] = [now];

  if (p.country) {
    const code = resolveCountryCode(p.country);
    if (!code) return null;
    clauses.push("n.country_code = ?");
    params.push(code);
  }
  if (p.noticeType) {
    const std = normalizeNoticeType(p.noticeType) as NoticeTypeStdCode;
    const type = OLD_TO_NEW[std];
    if (!type) return null;
    clauses.push("n.procurement_type = ?");
    params.push(type);
  }
  if (p.featuredOnly) clauses.push("n.is_opportunity = 1");
  if (Number.isFinite(p.budgetMin)) {
    clauses.push("n.amount_value >= ?");
    params.push(p.budgetMin);
  }
  if (Number.isFinite(p.budgetMax)) {
    clauses.push("n.amount_value <= ?");
    params.push(p.budgetMax);
  }
  const from = dateToEpoch(p.deadlineFrom);
  const to = dateToEpoch(p.deadlineTo, true);
  if (from != null) {
    clauses.push("n.deadline_at >= ?");
    params.push(from);
  }
  if (to != null) {
    clauses.push("n.deadline_at <= ?");
    params.push(to);
  }
  if (p.deadlineWithinDays) {
    clauses.push("n.deadline_at >= ? AND n.deadline_at <= ?");
    params.push(now, now + p.deadlineWithinDays * 86400);
  }
  if (p.commodityPath) {
    // 品目码统一读 notice_ugt_label：
    // L1 码（UGT-xx）只取主标签（level=1 AND is_primary=1，与品目墙计数同源）；
    // 深码（L2–L5）按 code 精确命中且不加 level 过滤，将来深码入表即可直接生效。
    if (/^UGT-\d{2}$/.test(p.commodityPath)) {
      clauses.push("EXISTS (SELECT 1 FROM notice_ugt_label c WHERE c.notice_id = n.id AND c.level = 1 AND c.is_primary = 1 AND c.code = ?)");
    } else {
      clauses.push("EXISTS (SELECT 1 FROM notice_ugt_label c WHERE c.notice_id = n.id AND c.code = ?)");
    }
    params.push(p.commodityPath);
  }
  if (p.wall) {
    if (p.wall.nodes.length === 0) return null;
    // 行业墙节点是 L1 码 → 同步切到 notice_ugt_label 的 L1 口径
    clauses.push(
      `EXISTS (SELECT 1 FROM notice_ugt_label c WHERE c.notice_id = n.id AND c.level = 1 AND c.is_primary = 1 AND c.code IN (${p.wall.nodes.map(() => "?").join(",")}))`
    );
    params.push(...p.wall.nodes);
  }
  return { clauses, params };
}

/**
 * 关键词条件：与 Meili 搜索字段同口径——三语标题 + 买家标准原文名/中文名；
 * 不搜正文和结构化拆解内容。q 为空时不追加。
 * 编号字段（source_notice_id / buyer_reference）已退出搜索域——编号搜索只认 notice.id。
 */
function appendSqlKeywordWhere(parts: SqlWhereParts, p: UnifiedSearchParams): void {
  if (!p.q) return;
  const { clauses, params } = parts;
  const parsed = parseAdvancedQuery(p.q);
  const terms = [...parsed.includes, ...parsed.phrases];
  const likeCond = "(n.title_orig LIKE ? OR n.title_zh LIKE ? OR n.title_en LIKE ? OR n.buyer_name_raw LIKE ? OR n.buyer_name_zh LIKE ?)";
  if (terms.length > 1) {
    // 与 Meili 路径同口径：all=每个词都 LIKE（AND），any=任一命中（OR）。
    // 兜底 SQL 与 Meili 的搜索字段保持同口径。
    const likeClauses = terms.map((term) => {
      const like = `%${term}%`;
      params.push(like, like, like, like, like);
      return likeCond;
    });
    clauses.push(`(${likeClauses.join(p.matchMode === "any" ? " OR " : " AND ")})`);
  } else if (terms.length === 1) {
    const like = `%${terms[0]}%`;
    clauses.push(likeCond);
    params.push(like, like, like, like, like);
  } else {
    const like = `%${p.q}%`;
    clauses.push(likeCond);
    params.push(like, like, like, like, like);
  }
  for (const exclude of parsed.excludes) {
    const like = `%${exclude}%`;
    clauses.push(`NOT ${likeCond}`);
    params.push(like, like, like, like, like);
  }
}

/**
 * 按站内公告编号（notice.id）精确点查一条卡片。
 * 复用 buildSqlWhere：方向墙 / 筛选条件 / 公开可见性一个不少；不满足条件返回 null。
 */
async function findNoticeCardByExactId(
  pool: Pool,
  p: UnifiedSearchParams,
  id: number,
): Promise<NoticeCardDto | null> {
  const parts = buildSqlWhere(p, Math.floor(Date.now() / 1000));
  if (!parts) return null;
  parts.clauses.push("n.id = ?");
  parts.params.push(id);
  const [rows] = (await pool.query(
    `SELECT ${CARD_SELECT}
       FROM notice n
       LEFT JOIN platform pl ON pl.id = n.platform_id
      WHERE ${parts.clauses.join(" AND ")}
      LIMIT 1`,
    parts.params
  )) as [RowDataPacket[], unknown];
  return rows[0] ? mapCardRow(rows[0]) : null;
}

/** Meili 设置异常/重建期间的 MySQL 兜底（只覆盖列表主查询） */
async function searchUnifiedSql(pool: Pool, p: UnifiedSearchParams): Promise<UnifiedSearchResult> {
  const now = Math.floor(Date.now() / 1000);
  const parts = buildSqlWhere(p, now);
  if (!parts) {
    return {
      items: [],
      total: 0,
      page: p.page,
      pageSize: p.pageSize,
      fallback: "mysql_degraded",
    };
  }
  appendSqlKeywordWhere(parts, p);
  const { clauses: where, params } = parts;

  const whereSql = where.join(" AND ");
  const [countRows] = (await pool.query(
    `SELECT COUNT(*) AS total FROM notice n WHERE ${whereSql}`,
    params
  )) as [RowDataPacket[], unknown];
  const total = Number(countRows[0]?.total || 0);

  // 「有截止优先」与索引侧 has_deadline:desc 同义：主表用 deadline_at > 0 现算
  const hasDeadline = "(COALESCE(n.deadline_at, 0) > 0)";
  const order =
    p.sort === "deadline"
      ? `${hasDeadline} DESC, n.deadline_at ASC`
      : p.sort === "deadline_farthest"
        ? `${hasDeadline} DESC, n.deadline_at DESC`
        : "n.id DESC";
  const offset = (p.page - 1) * p.pageSize;
  const [rows] = (await pool.query(
    `SELECT ${CARD_SELECT}
       FROM notice n
       LEFT JOIN platform pl ON pl.id = n.platform_id
      WHERE ${whereSql}
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    [...params, p.pageSize, offset]
  )) as [RowDataPacket[], unknown];

  return {
    items: rows.map(mapCardRow) as unknown as Record<string, unknown>[],
    total,
    page: p.page,
    pageSize: p.pageSize,
    fallback: "mysql_degraded",
  };
}

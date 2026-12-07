/**
 * 采购公告搜索/详情 API
 * Notice search and detail API functions
 */
import type { NoticeResponse, NoticeItem, NoticeTranslation } from "../types";
import type { NoticeListDto, NoticeDetailDto, NoticeCardDto } from "@/types/notice-api";
import { toNoticeDetailView } from "./noticeDetailAdapter";
import { toNoticeItemView } from "./noticeCardAdapter";
import { api, apiCached, buildQuery, downloadFile } from "@/core/http";
import { CACHE_TTL_STANDARD_MS } from "@/shared/constants/time";

/**
 * 国家下拉数据。
 *
 * `code` 是筛选与 URL 的唯一键（ISO2，语言中立）；`country` 只用于展示。
 * 2026-12-05 起服务端同时返回两者——此前只有英文名，前端只能把名字当筛选值，
 * 后端再拿前两个字母猜码（"South Korea"→"SO"，筛成了索马里）。
 */
export const fetchNoticeCountries = () =>
  apiCached<Array<{ code: string; country: string; count: number }>>("/api/notices/countries");

// B1 legacy 清理（2026-08-20）：身份一律由 JWT 承载（api() 自动携带），
// 不再拼装已废弃的 user_key 参数（服务端早已忽略该参数，且会污染 apiCached 的 URL 缓存 key）。
export const viewNotice = (noticeId: number) =>
  api(`/api/notices/${noticeId}/view`, {
    method: "POST",
    body: {},
  }).catch((e) => console.warn("[Notices] 浏览记录上报失败:", e));

export const expressInterest = (noticeId: number, interestType: "interested" | "subscribed") =>
  api(`/api/notices/${noticeId}/interest`, {
    method: "POST",
    body: { interest_type: interestType },
  });

/** 详情/预览的机构名与平台名按界面语言下发（统一中文 2026-10-28）：
 *  locale 走查询参而非请求头，因为 apiCached 以 URL 为键——不进 URL 就会
 *  在切换语言后继续复用上一语言的 10 分钟缓存。 */
export const fetchNoticeDetail = async (noticeId: number, locale?: string): Promise<NoticeItem> => {
  const qs = locale ? `?locale=${encodeURIComponent(locale)}` : "";
  const dto = await apiCached<NoticeDetailDto>(
    `/api/notices/${noticeId}/detail${qs}`,
    10 * 60 * 1000
  );
  return toNoticeDetailView(dto);
};

export const fetchNoticePreview = async (
  noticeId: number,
  locale?: string
): Promise<Partial<NoticeItem>> => {
  const qs = locale ? `?locale=${encodeURIComponent(locale)}` : "";
  const dto = await apiCached<NoticeCardDto>(
    `/api/notices/${noticeId}/preview${qs}`,
    10 * 60 * 1000
  );
  return toNoticeItemView(dto);
};

/** 公告全文端点的响应（命名红线②：响应键 camelCase；与 NoticeItem 内部 snake 字段不同名） */
export interface NoticeContentResult {
  description: string;
  title: string;
  descriptionCn: string;
  originalDescription?: string;
}

export const fetchNoticeContent = (noticeId: number): Promise<NoticeContentResult> => {
  const url = `/api/notices/${noticeId}/content`;
  return apiCached<NoticeContentResult>(url, 10 * 60 * 1000);
};

// 翻译 API 不使用 apiCached：后端已有数据库缓存（notice_translations），
// 前端二次缓存会导致原文响应被缓存 5 分钟，即使后端翻译完成仍返回原文。
// source="curated"：翻译「平台整理」的中文内容（外文环境兜底），源文本是 description_cn 而非源站原文。
export const fetchNoticeTranslation = (noticeId: number, lang: string, source?: "curated") =>
  api<NoticeTranslation>(
    `/api/notices/${noticeId}/translation?lang=${encodeURIComponent(lang)}${source ? `&source=${source}` : ""}`
  );

/**
 * 下载中文版订单拆解报告（Word 文档）
 * B1 配套修复（2026-08-20）：下载端点 requireAuth 仅认 JWT，纯 <a> 链接无法携带
 * Authorization 头（退役前依赖已废弃的 query user_key），改为带 Token 拉取 Blob 后本地保存。
 */
export async function downloadNoticeReport(reportUrl: string): Promise<void> {
  // 统一走 api-client 的 downloadFile 通道（自动携带 Bearer + Content-Disposition 文件名解析）
  await downloadFile(reportUrl, "report.docx");
}

/**
 * 统一搜索 API（重构方案 §4.1）：单一端点。
 * 只有 mode=default 全量搜索（mode=recommended 随推荐功能 2026-11-30 下线；
 * mode=prefs 随「主营行业」下线一并退役：行业范围由订阅大类+行业墙界定，不再由用户偏好声明）
 */
export const fetchUnifiedSearch = (
  params: {
    mode: "default";
    page: number;
    pageSize: number;
    locale?: string;
    /** 品目大类码（UGT-G-xx，32 类之一） */
    /** 品目树筛选键（UGT 节点码，五级下拉第二~五级）——与大类同一条链的收窄 */
    commodityPath?: string;
    q?: string;
    country?: string;
    deadlineFrom?: string;
    deadlineTo?: string;
    deadlineWithinDays?: number;
    noticeType?: string;
    featured?: boolean;
    sort?: string;
    budgetMin?: number;
    budgetMax?: number;
    /** 预算筛选币种（ISO 4217）；金额按该币种原值比较，不做汇率换算 */
    budgetCurrency?: string;
    /** 关键词匹配模式：all=硬 AND（默认），any=OR（任一命中） */
    matchMode?: "all" | "any";
  },
  signal?: AbortSignal
): Promise<NoticeListDto> => {
  // B1 legacy 退役（2026-08-19）：user_key 兜底参数已删除，身份由 JWT 承载（api() 自动携带）
  const qs = buildQuery({
    mode: params.mode,
    page: params.page,
    page_size: params.pageSize,
    locale: params.locale,
    commodity: params.commodityPath,
    q: params.q,
    country: params.country,
    deadline_from: params.deadlineFrom,
    deadline_to: params.deadlineTo,
    deadline_within_days: params.deadlineWithinDays,
    notice_type: params.noticeType,
    featured: params.featured ? "1" : undefined,
    sort: params.sort && params.sort !== "latest" ? params.sort : undefined,
    budget_min: params.budgetMin?.toString(),
    budget_max: params.budgetMax?.toString(),
    budget_currency: params.budgetCurrency,
    match_mode: params.matchMode === "any" ? "any" : undefined,
  });
  // 客户端 TTL 与服务端结果缓存同口径（CACHE_TTL_STANDARD_MS=5 分钟）：
  // 原先写 60s，而列表翻页的预取只向前一页（useSearchResults 预取 page+1），
  // 于是只要在一页停留超过 1 分钟，预取条目就过期，下一跳又回到冷路径 ——
  // 用户感知为「1-2、3-4 成对快，其余长加载」。两端对齐后预取链才能连续。
  return apiCached<NoticeListDto>(
    `/api/notices/unified-search?${qs}`,
    CACHE_TTL_STANDARD_MS,
    signal
  );
};

/**
 * 相似公告（按 旧品类品类语义相似，最多 limit 条；无同类返回空数组，服务端不做兜底）
 */
export const fetchSimilarNotices = async (
  noticeId: number,
  limit = 6,
  locale?: string,
  signal?: AbortSignal
): Promise<NoticeResponse> => {
  const qs = buildQuery({ limit, locale });
  const dto = await apiCached<{ items: NoticeCardDto[] }>(
    `/api/notices/${noticeId}/similar?${qs}`,
    60 * 1000,
    signal
  );
  const items = (dto.items ?? []).map(toNoticeItemView);
  return { items, total: items.length, page: 1, page_size: items.length };
};

// ── 收藏（用户私有书签） ──

/** 收藏/取消收藏（toggle，返回切换后的状态） */
export const toggleNoticeFavorite = (noticeId: number) =>
  api<{ favorited: boolean }>(`/api/notices/${noticeId}/favorite`, { method: "POST" });

/** 用户已收藏的公告 id 集合（状态回显，不走缓存保证即时性） */
export const fetchNoticeFavoriteIds = () => api<{ ids: number[] }>("/api/notices/favorites/ids");

/** 我的收藏（分页，按收藏时间倒序）——接口返回 NoticeCardDto，客户端转现有卡片视图 */
export const fetchNoticeFavorites = async (params: { page?: number; limit?: number } = {}) => {
  const res = await api<{ total: number; page: number; limit: number; list: NoticeCardDto[] }>(
    `/api/notices/favorites?page=${params.page ?? 1}&limit=${params.limit ?? 20}`
  );
  return { ...res, list: res.list.map(toNoticeItemView) };
};

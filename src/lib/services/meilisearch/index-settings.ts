/**
 * Meilisearch 公告索引设置（searchable / filterable / sortable / ranking / pagination）
 *
 * @module lib/services/meilisearch/index-settings
 * @description 从 client.ts 拆出：索引设置的唯一事实源，ensureIndex 与全量重建的临时索引共用。
 */
import type { Settings } from "meilisearch";

/** 深分页上限（offset 顺序跳过 N 条，超过该值拒绝，避免单请求拖垮实例） */
const MAX_TOTAL_HITS = Number(process.env.MEILI_MAX_TOTAL_HITS || "10000");
export function buildNoticeIndexSettings(): Settings {
  // 2026-12-03 切新主表 notice：文档字段 = 新主表语义（procurement_type / notice_kind 数字枚举、
  // deadline_at、item_codes 数组），不再有服务表的字符串类型码与 backbone_path。
  // 查询侧 `notice-v2/unified-search` 的 filter 用到的每个字段都必须在 filterableAttributes 里，
  // 否则 Meili 直接返回 invalid filter（不会降级）。
  const contentFields = [
    "title_orig", "title_zh", "content_orig",
  ];
  return {
    // 编号搜索只认站内主键 notice.id（主键点查，不进 Meili 全文检索）。
    // source_notice_id（源站编号）/ reference（采购方参考号）不再作为可搜索/可筛选字段：
    // 旧编号/参考号输入不再能搜到公告，编号搜索只认 notice.id。
    searchableAttributes: [
      ...contentFields,
      "buyer_name_raw",
      "buyer_name_zh",
    ],
    filterableAttributes: [
      "country_code",
      "country_codes",
      "buyer_name_raw",
      "buyer_name_zh",
      // 采购方式 / 公告阶段：数字枚举，查询侧直接 filter procurement_type = 3 之类
      "procurement_type",
      "notice_kind",
      // 截止：deadline_at（0=无截止）+ has_deadline（只服务排序/「有截止优先」）
      "deadline_at",
      "deadline_state",
      "deadline_type",
      "has_deadline",
      // 生命周期与精选：查询侧固定过滤 lifecycle = 1
      "lifecycle",
      "is_opportunity",
      // 预算区间筛选
      "amount_value",
      "amount_currency",
      // 「含原始文件」筛选依据（notice_doc 存在性）
      "has_attachments",
      // 品目码数组（notice_item_code）：品目树下拉与行业墙可见性判定
      "item_codes",
      "platform_id",
    ],
    sortableAttributes: ["deadline_at", "id", "has_deadline", "published_at", "amount_value"],
    rankingRules: [
      "words",
      "typo",
      "proximity",
      "attribute",
      "exactness",
      "sort",
    ],
    // ── 中文分词升级（Meilisearch 1.8 起提供原生 CJK 分词能力，替代 jieba 手动预处理）──
    // 配置 CJK 语言（zho）即启用引擎内置中文分词，索引与查询两侧口径对称；
    // 其余语言仅获得对应停用词/词法处理，拉丁/西里尔/阿拉伯字段不受影响。
    // 注意：不再手动设置 stopWords——显式设置会覆盖内置停用词表，交由语言配置管理。
    // 字段版本：v1.11 起 `configuredLanguages` 被重命名为 `localizedAttributes`（v1.12 彻底移除旧名），
    // 且格式由语言码数组改为「按属性模式分组」的对象数组，故此处使用 localizedAttributes。
    localizedAttributes: [
      { attributePatterns: ["*"], locales: ["zho", "eng", "fra", "rus", "spa", "ara"] },
    ],
    // 领域专有名词：作为单一词条解析，避免被原生分词器过度切分降低召回。
    dictionary: [
      "联合国采购",
      "联合国",
      "世界粮食计划署",
      "联合国开发计划署",
      "联合国儿童基金会",
      "世界卫生组织",
      "采购机会",
      "投标资格",
    ],
    // 检索侧仅取 id（meiliQuery/getLastSyncedId 均 attributesToRetrieve:["id"]），
    // 收敛 displayedAttributes 可显著缩减索引体积、加快 swap 后加载。
    displayedAttributes: ["id"],
    // 服务端搜索熔断：低于客户端 5s 超时，高负载时返回部分结果而非整体降级 MySQL。
    searchCutoffMs: Number(process.env.MEILI_SEARCH_CUTOFF_MS || 4000),
    pagination: {
      maxTotalHits: MAX_TOTAL_HITS,
    },
  };
}

/**
 * Meilisearch 文档构建（准入谓词 / 同步 SQL / 文档映射）
 *
 * @module lib/services/meilisearch/sync-doc
 * @description 从 sync.ts 拆出：索引准入片段、新主表同步 SQL、主表行 → Meili 文档。
 *              纯映射，不含同步编排与索引切换。
 */
import type { RowDataPacket } from "mysql2/promise";
import { PIPELINE_EXPIRY_GRACE_SECONDS } from "../../utils/notice-expired";
/**
 * 索引准入片段（2026-12-03 切新主表 notice）：只灌「查询侧能命中」的文档。
 *
 * 查询侧 `notice-v2/unified-search` 的固定过滤是 `lifecycle = 1`，所以：
 *   · `lifecycle <> 1`（awarded / withdrawn）不进索引——就算灌进去也永远搜不到，
 *     只会占索引体积（当前 30,565 条）；
 *   · 稳定过期（有截止且超过 7 天清退余量）不灌——口径与 `utils/notice-expired`
 *     同源，避免「先灌死行再删」两段式空转；
 *   · `visibility <> 1`（targeted）不进公开索引。
 *
 * [2026-12-04 修复] 原写法 `NOT (n.deadline_at > 0 AND n.deadline_at < now - 余量)` 在
 * `deadline_at IS NULL` 时按三值逻辑求值为 NULL ⇒ WHERE 判否 ⇒ **无截止日期的公告整批
 * 漏灌索引**（实测 lifecycle=1 里 215,321 行，占 28%；查询侧 filter 明确用
 * `has_deadline = 0 OR deadline_at >= now` 收留它们，两侧口径因此对着干）。
 * 与 `utils/notice-expired` 里 030-b / 2026-11-14 两次修复同一类坑，这里显式列「无截止」。
 */
export const NOTICE_SYNC_ADMISSION =
  `(n.lifecycle = 1 AND n.visibility = 1 ` +
  `AND (n.deadline_at IS NULL OR n.deadline_at = 0 ` +
  `OR n.deadline_at >= UNIX_TIMESTAMP() - ${PIPELINE_EXPIRY_GRACE_SECONDS}))`;

// ── 机构归一：Meili 从主表读已归好的 buyer_name（buyer_group 维度 2026-10-31 退役）。
//（2026-10-31 机构口径收敛：买家实体匹配唯一入口见 buyer/entity-index；旧 agency_aliases 已退役）──

// ── 支持的语言列表：唯一来源 utils/languages ──
//（#8：normalizeNoticeType 已迁至 utils/notice-type.ts，本文件仅保留同步职责）

/**
 * 构建同步文档（2026-12-03 切新主表 notice）
 *
 * 文档字段 = 新主表语义，不再有服务表的字符串类型码：
 *   · `procurement_type` / `notice_kind` 数字枚举直接进索引（查询侧 filter 用数字）；
 *   · `deadline_at` 沿用「0 = 无截止」的索引内部约定，`has_deadline` 只服务排序；
 *   · `item_codes` = L1 新口径（notice_ugt_label, level=1，多标签）+ 旧 notice_item_code 的 L2–L5 深层码；
 *   · `id` = notice.id（Meili primaryKey 契约，与站点所有链接同一 id 语义）。
 */
export function buildSyncDocFromNotice(r: RowDataPacket) {
  // 国别：ISO2 主国家 + 多国 facet（展示国名由前端按码查表）
  const countryCodes = Array.isArray(r.country_codes)
    ? (r.country_codes as unknown[]).map((c) => String(c))
    : String(r.country_codes ?? "")
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((s) => s.replace(/["'\s]/g, ""))
        .filter(Boolean);
  // 品目码：JSON_ARRAYAGG 返回数组（mysql2 已解析）或 JSON 字符串
  const itemCodes = Array.isArray(r.item_codes)
    ? (r.item_codes as unknown[]).map((c) => String(c))
    : String(r.item_codes ?? "")
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((s) => s.replace(/["'\s]/g, ""))
        .filter(Boolean);
  const deadlineAt = Number(r.deadline_at) || 0;

  return {
    id: Number(r.id),
    source_notice_id: String(r.source_notice_id || ""),
    reference: String(r.reference || ""),
    title_orig: String(r.title_orig || ""),
    title_zh: String(r.title_zh || ""),
    title_en: String(r.title_en || ""),
    country_code: String(r.country_code || ""),
    country_codes: countryCodes,
    buyer_name_raw: String(r.buyer_name_raw || ""),
    buyer_name_zh: String(r.buyer_name_zh || ""),
    procurement_type: Number(r.procurement_type) || 0,
    notice_kind: Number(r.notice_kind) || 0,
    deadline_at: deadlineAt,
    has_deadline: deadlineAt ? 1 : 0,
    deadline_precision: Number(r.deadline_precision) || 0,
    deadline_state: Number(r.deadline_state) || 0,
    deadline_type: Number(r.deadline_type) || 0,
    published_at: Number(r.published_at) || 0,
    lifecycle: Number(r.lifecycle) || 0,
    is_opportunity: Number(r.is_opportunity) ? 1 : 0,
    amount_value: Number(r.amount_value) || 0,
    amount_currency: String(r.amount_currency || ""),
    platform_id: Number(r.platform_id) || 0,
    has_attachments: Number(r.has_attachments) ? 1 : 0,
    item_codes: itemCodes,
  };
}

/**
 * 新主表同步 SQL（单表 + 两个按主键点查的子查询）。
 *
 * `item_codes` / `has_attachments` 用相关子查询而非 JOIN：两者都走
 * `notice_item_code.uk_notice_code(notice_id, code)` / `notice_doc.idx_notice` 前缀，
 * 787K 行全量重建时是索引点查；JOIN + GROUP BY 反而会物化大中间结果。
 */
export const NOTICE_SYNC_SQL = `
  SELECT n.id AS id,
         n.source_notice_id AS source_notice_id,
         n.buyer_reference AS reference,
         n.title_orig AS title_orig,
         n.title_zh AS title_zh,
         n.title_en AS title_en,
         n.country_code AS country_code,
         n.country_codes AS country_codes,
         n.buyer_name_raw AS buyer_name_raw,
         n.buyer_name_zh AS buyer_name_zh,
         n.procurement_type AS procurement_type,
         n.notice_kind AS notice_kind,
         n.deadline_at AS deadline_at,
         n.deadline_precision AS deadline_precision,
         n.deadline_state AS deadline_state,
         n.deadline_type AS deadline_type,
         n.published_at AS published_at,
         n.lifecycle AS lifecycle,
         n.visibility AS visibility,
         n.is_opportunity AS is_opportunity,
         n.amount_value AS amount_value,
         n.amount_currency AS amount_currency,
         n.platform_id AS platform_id,
         n.last_fetched_at AS last_fetched_at,
         EXISTS (SELECT 1 FROM notice_doc d WHERE d.notice_id = n.id) AS has_attachments,
         JSON_MERGE_PRESERVE(
           COALESCE((SELECT JSON_ARRAYAGG(c.code) FROM notice_ugt_label c WHERE c.notice_id = n.id AND c.level = 1 AND c.is_primary = 1), JSON_ARRAY()),
           COALESCE((SELECT JSON_ARRAYAGG(c.code) FROM notice_item_code c WHERE c.notice_id = n.id AND c.level >= 2), JSON_ARRAY())
         ) AS item_codes
    FROM notice n
`;

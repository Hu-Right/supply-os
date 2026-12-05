/**
 * 相似公告（新主表 notice + notice_item_code）
 *
 * @module lib/services/notice-v2/similar
 *
 * @description 判定依据**只有品目码**：同一条公告名下的品目码与候选公告有交集才算相似。
 *
 *              [2026-12-05] 移除「同国家」兜底，并把排序从「只看发布时间」改为
 *              「共同品目码数量优先」。原因（线上实测）：
 *
 *                - 品目码覆盖率只有 9.0%（38,534 / 429,374 未过期公告），
 *                  原实现是「同码 OR 同国家」，导致 91% 的公告实际退化为
 *                  「同国家最新 6 条」——墨西哥的医疗设备标书会推荐同国的修路公告，
 *                  与「相似」名实不符。
 *                - 有品目码的公告 100% 都能找到同码伙伴（全库 4,426 个码，
 *                  其中 2,825 个被 ≥2 条公告共用），所以去掉国家兜底不会出现
 *                  「有码却推不出」的情况，只会让无码公告返回空数组。
 *                - 单码挂载规模差异极大（最大 9,294 条，中位 5 条）。只按时间排序时，
 *                  一条只共享粗码的公告会排在同享多个细码的公告之前。
 *
 *              最终排序：**最深共同码层级 DESC → 共同码数量 DESC → 发布时间 DESC**。
 *              品目码存全路径（祖先码齐全），所以「最深共同层级」等价于
 *              「精确同码 → 同父 → 同大类」的逐级回退。只比共同码数量会被
 *              横跨多个大类的宽口径公告抢占前排，故层级优先。
 *
 *              无品目码 → 直接返回空数组（由调用方决定隐藏入口还是显示空态）。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { NoticeCardDto } from "@/types/notice-api";

const CARD_SELECT = `
  n.id AS id,
  n.source_notice_id AS sourceNoticeId,
  n.buyer_reference AS buyerReference,
  n.title_orig AS titleOrig,
  n.title_zh AS titleZh,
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

function parseAttachments(v: unknown): Array<{ name?: string; url?: string; type?: string }> {
  if (Array.isArray(v)) return v as Array<{ name?: string; url?: string; type?: string }>;
  if (typeof v === "string" && v.trim()) {
    try {
      const x = JSON.parse(v);
      return Array.isArray(x) ? x : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * 按品目码取相似公告。
 *
 * 两条公告共同持有的品目码越多，排得越前；同分再按发布时间倒序。
 * 源公告没有品目码时直接返回空数组（不退回国家维度）。
 */
export async function getSimilarNoticesV2(
  pool: Pool,
  id: number,
  limit = 6
): Promise<NoticeCardDto[]> {
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 6, 1), 12);

  // ① 取源公告的品目码（去重；单条公告最多见过 108 个码）
  const [codeRows] = (await pool.query(
    `SELECT DISTINCT c.code AS code FROM notice_item_code c WHERE c.notice_id = ?`,
    [id]
  )) as [RowDataPacket[], unknown];
  const codes = codeRows.map((r) => String((r as { code?: unknown }).code ?? "")).filter(Boolean);
  if (codes.length === 0) return [];

  // ② 候选集按「最深的共同品目码层级」优先，再比共同码数量。
  //
  //    品目码存的是**全路径**（实测 156/156 条公告祖先码齐全）：挂了 UGT-01010101 的
  //    公告同时也会挂 UGT-010101 / UGT-0101 / UGT-01。所以「共同码数量」天然带层级，
  //    但只比数量会失真：一条横跨 15 个大类的公告（真实样本见过 108 个码）会让
  //    「共享 3 个大类」压过「共享 2 级的同一细分品类」。改为先比最深共同层级，
  //    等价于「精确同码 → 同父 → 同大类」逐级回退。
  const placeholders = codes.map(() => "?").join(",");
  const [rows] = (await pool.query(
    `SELECT ${CARD_SELECT}
       FROM notice n
       LEFT JOIN platform pl ON pl.id = n.platform_id
       JOIN (
         SELECT c2.notice_id AS nid,
                COUNT(DISTINCT c2.code) AS shared,
                MAX(CASE
                      WHEN c2.code LIKE '%-%'
                      THEN CHAR_LENGTH(SUBSTRING_INDEX(c2.code, '-', -1)) / 2
                      ELSE 1
                    END) AS maxdepth
           FROM notice_item_code c2
          WHERE c2.code IN (${placeholders})
          GROUP BY c2.notice_id
       ) m ON m.nid = n.id
      WHERE n.id <> ?
        AND n.lifecycle = 1
        AND (n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())
      ORDER BY m.maxdepth DESC, m.shared DESC, COALESCE(n.published_at, 0) DESC, n.id DESC
      LIMIT ?`,
    [...codes, id, safeLimit]
  )) as [RowDataPacket[], unknown];

  return rows.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: Number(r.id),
      sourceNoticeId: String(r.sourceNoticeId || ""),
      buyerReference: r.buyerReference == null ? null : String(r.buyerReference),
      titleOrig: String(r.titleOrig || ""),
      titleZh: r.titleZh == null ? null : String(r.titleZh),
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
  });
}

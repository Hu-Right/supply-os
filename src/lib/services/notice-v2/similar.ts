/**
 * 相似公告（新主表 notice + notice_item_code）
 *
 * @module lib/services/notice-v2/similar
 * @description 按公告自身的品目码找同码公告；无码时按同国家兜底。
 *              只返回 NoticeCardDto，不再读 notice_public.backbone_path。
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

export async function getSimilarNoticesV2(pool: Pool, id: number, limit = 6): Promise<NoticeCardDto[]> {
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 6, 1), 12);
  const [sourceRows] = (await pool.query(
    `SELECT country_code AS countryCode,
            (SELECT JSON_ARRAYAGG(c.code) FROM notice_item_code c WHERE c.notice_id = n.id) AS codes
       FROM notice n WHERE n.id = ? LIMIT 1`,
    [id],
  )) as [RowDataPacket[], unknown];
  const source = sourceRows[0] as { countryCode?: string; codes?: unknown } | undefined;
  if (!source) return [];
  const codes = Array.isArray(source.codes) ? (source.codes as string[]) : [];
  const country = source.countryCode ? String(source.countryCode) : "";
  if (codes.length === 0 && !country) return [];

  const where: string[] = [
    "n.id <> ?",
    "n.lifecycle = 1",
    "(n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())",
  ];
  const params: unknown[] = [id];
  const matchParts: string[] = [];
  if (codes.length > 0) {
    matchParts.push(`EXISTS (SELECT 1 FROM notice_item_code c WHERE c.notice_id = n.id AND c.code IN (${codes.map(() => "?").join(",")}))`);
    params.push(...codes);
  }
  if (country) {
    matchParts.push("n.country_code = ?");
    params.push(country);
  }
  where.push(`(${matchParts.join(" OR ")})`);

  const [rows] = (await pool.query(
    `SELECT ${CARD_SELECT}
       FROM notice n
       LEFT JOIN platform pl ON pl.id = n.platform_id
      WHERE ${where.join(" AND ")}
      ORDER BY COALESCE(n.published_at, 0) DESC, n.id DESC
      LIMIT ?`,
    [...params, safeLimit],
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

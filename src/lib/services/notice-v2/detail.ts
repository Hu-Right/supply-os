/**
 * 详情页数据接口（新主表 notice + 子表）
 *
 * @module lib/services/notice-v2/detail
 * @description 只读 notice / notice_doc / notice_extract / notice_item /
 *              notice_requirement / notice_time_point / platform；
 *              返回 NoticeDetailDto，不返回旧 notice_public 字段。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import type {
  NoticeDetailDto,
  NoticeDocDto,
  NoticeItemDto,
  NoticeRequirementDto,
  NoticeTimePointDto,
} from "@/types/notice-api";

export async function getNoticeDetailDto(pool: Pool, id: number): Promise<NoticeDetailDto | null> {
  // 五个查询全部按 notice.id 独立取数（子表用子查询解析 active_extract_id），
  // 因此一轮并发即可：原先「主查询 → 子表」两跳，在远端库上白白多付一次往返。
  const [mainResult, docs, items, requirements, timePoints] = await Promise.all([
    pool.query(
      `SELECT n.id AS id,
              n.merged_into_notice_id AS mergedIntoNoticeId,
              n.source_notice_id AS sourceNoticeId,
              n.buyer_reference AS buyerReference,
              n.source_url AS sourceUrl,
              n.title_orig AS titleOrig,
              n.title_zh AS titleZh,
              n.content_orig AS contentOrig,
              n.content_zh AS contentZh,
              n.country_code AS countryCode,
              n.country_codes AS countryCodes,
              n.buyer_id AS buyerId,
              n.buyer_name_raw AS buyerNameRaw,
              n.buyer_name_zh AS buyerNameZh,
              pl.name_cn AS platformName,
              n.procurement_type AS procurementType,
              n.notice_kind AS noticeKind,
              n.lifecycle AS lifecycle,
              n.published_at AS publishedAt,
              n.deadline_at AS deadlineAt,
              n.deadline_precision AS deadlinePrecision,
              n.deadline_state AS deadlineState,
              n.deadline_type AS deadlineType,
              n.deadline_timezone AS deadlineTimezone,
              n.timezone_source AS timezoneSource,
              n.amount_value AS amountValue,
              n.amount_currency AS amountCurrency,
              n.amount_state AS amountState,
              n.amount_raw AS amountRaw,
              n.incoterm AS incoterm,
              n.payment_terms AS paymentTerms,
              n.delivery_days_required AS deliveryDaysRequired,
              n.contract_duration_days AS contractDurationDays,
              n.contacts AS contacts,
              n.registration_level AS registrationLevel,
              n.beneficiary_countries AS beneficiaryCountries,
              n.industry_code AS industryCode,
              n.is_opportunity AS isOpportunity,
              n.active_extract_id AS activeExtractId,
              n.entry_source AS entrySource,
              n.rfq_status AS rfqStatus,
              e.summary_zh AS summaryZh,
              e.summary_en AS summaryEn
         FROM notice n
         LEFT JOIN platform pl ON pl.id = n.platform_id
         LEFT JOIN notice_extract e ON e.id = n.active_extract_id
        WHERE n.id = ? LIMIT 1`,
      [id],
    ),
    pool.query(
      `SELECT seq, name, source_url AS url, mime, size_bytes AS sizeBytes, text_status AS textStatus
         FROM notice_doc WHERE notice_id = ? ORDER BY seq`,
      [id],
    ),
    pool.query(
      `SELECT seq, name_zh AS nameZh, name_en AS nameEn, quantity, unit, specs,
              ugt_code AS ugtCode, raw_text AS rawText
         FROM notice_item
        WHERE extract_id = (SELECT active_extract_id FROM notice WHERE id = ?)
        ORDER BY seq`,
      [id],
    ),
    pool.query(
      `SELECT seq, type, importance, is_gate AS isGate, title,
              raw_text AS rawText, confidence
         FROM notice_requirement
        WHERE extract_id = (SELECT active_extract_id FROM notice WHERE id = ?)
        ORDER BY seq`,
      [id],
    ),
    pool.query(
      `SELECT kind, \`at\`, timezone, \`precision\`, label
         FROM notice_time_point WHERE notice_id = ? ORDER BY kind, seq`,
      [id],
    ),
  ]);

  const rows = mainResult[0] as RowDataPacket[];
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  // 平台 RFQ 草稿在 notice 聚合里有独立 lifecycle；公开公告接口不能读取草稿。
  if (Number(row.entrySource) === 2 && Number(row.rfqStatus) === 1) return null;

  // 跨平台去重:从行访问解析到主行(响应体为主行数据,mergedFromNoticeId 记录原始请求 id)。
  // 只跟一层——主行不可能再是从行(回填/对账保证指向主行)。
  if (row.mergedIntoNoticeId != null) {
    const primary = await getNoticeDetailDto(pool, Number(row.mergedIntoNoticeId));
    if (primary) return { ...primary, mergedFromNoticeId: Number(row.mergedIntoNoticeId) };
    // 主行不存在(异常态):退回从行自身数据继续组装
  }

  const docsRows = docs[0] as NoticeDocDto[];
  const itemsRows = items[0] as NoticeItemDto[];
  const requirementsRows = requirements[0] as NoticeRequirementDto[];
  const timePointRows = timePoints[0] as NoticeTimePointDto[];

  // 多平台版本区块:主行反查各平台从行(来源信息零丢失)
  const [alsoRows] = await pool.query(
    `SELECT m.id, m.source_url AS sourceUrl,
            pl.name_cn AS platformName
       FROM notice m
       LEFT JOIN platform pl ON pl.id = m.platform_id
      WHERE m.merged_into_notice_id = ?
      ORDER BY m.id`,
    [Number(row.id)],
  );
  const alsoOn = (alsoRows as Array<Record<string, unknown>>).map((r) => ({
    noticeId: Number(r.id),
    platformName: r.platformName == null ? null : String(r.platformName),
    sourceUrl: r.sourceUrl == null ? null : String(r.sourceUrl),
  }));

  return {
    id: Number(row.id),
    sourceNoticeId: String(row.sourceNoticeId || ""),
    buyerReference: row.buyerReference == null ? null : String(row.buyerReference),
    sourceUrl: String(row.sourceUrl || ""),
    titleOrig: String(row.titleOrig || ""),
    titleZh: row.titleZh == null ? null : String(row.titleZh),
    contentOrig: row.contentOrig == null ? null : String(row.contentOrig),
    contentZh: row.contentZh == null ? null : String(row.contentZh),
    summaryZh: row.summaryZh == null ? null : String(row.summaryZh),
    summaryEn: row.summaryEn == null ? null : String(row.summaryEn),
    countryCode: row.countryCode == null ? null : String(row.countryCode),
    countryCodes: row.countryCodes ?? null,
    buyerId: row.buyerId == null ? null : Number(row.buyerId),
    buyerNameRaw: row.buyerNameRaw == null ? null : String(row.buyerNameRaw),
    buyerNameZh: row.buyerNameZh == null ? null : String(row.buyerNameZh),
    platformName: row.platformName == null ? null : String(row.platformName),
    procurementType: Number(row.procurementType) || 0,
    noticeKind: Number(row.noticeKind) || 0,
    lifecycle: Number(row.lifecycle) || 0,
    publishedAt: row.publishedAt == null ? null : Number(row.publishedAt),
    deadlineAt: row.deadlineAt == null ? null : Number(row.deadlineAt),
    deadlinePrecision: Number(row.deadlinePrecision) || 0,
    deadlineState: Number(row.deadlineState) || 0,
    deadlineType: Number(row.deadlineType) || 0,
    deadlineTimezone: row.deadlineTimezone == null ? null : String(row.deadlineTimezone),
    timezoneSource: Number(row.timezoneSource) || 0,
    amountValue: row.amountValue == null ? null : String(row.amountValue),
    amountCurrency: row.amountCurrency == null ? null : String(row.amountCurrency),
    amountState: Number(row.amountState) || 0,
    amountRaw: row.amountRaw == null ? null : String(row.amountRaw),
    incoterm: row.incoterm == null ? null : String(row.incoterm),
    paymentTerms: row.paymentTerms == null ? null : String(row.paymentTerms),
    deliveryDaysRequired: row.deliveryDaysRequired == null ? null : Number(row.deliveryDaysRequired),
    contractDurationDays: row.contractDurationDays == null ? null : Number(row.contractDurationDays),
    contacts: row.contacts ?? null,
    registrationLevel: Number(row.registrationLevel) || 0,
    beneficiaryCountries: row.beneficiaryCountries == null ? null : String(row.beneficiaryCountries),
    industryCode: row.industryCode == null ? null : String(row.industryCode),
    isOpportunity: Boolean(row.isOpportunity),
    docs: docsRows,
    items: itemsRows,
    requirements: requirementsRows,
    timePoints: timePointRows,
    coreLocked: false,
    alsoOn,
  };
}

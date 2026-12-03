/**
 * 开放 API — 工程类商机
 *
 * @description 2026-12-04：不再读 bid_opportunities。工程类 = notice.procurement_category=2
 *              或行业码落在工程大类；商机字段由 opportunity-view 从 notice 子表现场拼装。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { toBeijingUnixTs } from "../../utils/notice-expired";
import {
  engineeringItemViewsOf,
  engineeringItemViewOf,
  engineeringStatsViewOf,
  type EngineeringItemView,
  type EngineeringRow,
  type EngineeringStatsRow,
  type EngineeringStatsView,
} from "./view";
import { loadOpportunityViewById, type OpportunityViewRow } from "../notices/opportunity-view";

export interface EngineeringListParams {
  page: number;
  limit: number;
  country?: string;
  noticeType?: string;
  deadlineFrom?: string;
  deadlineTo?: string;
  keyword?: string;
}

export interface EngineeringListResult {
  total: number;
  page: number;
  limit: number;
  items: EngineeringItemView[];
}

function whereFor(params: EngineeringListParams): { sql: string; args: unknown[] } {
  const where: string[] = [
    "n.is_opportunity = 1",
    "n.procurement_category = 2",
    "n.lifecycle = 1",
    "(n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())",
  ];
  const args: unknown[] = [];
  if (params.country) {
    where.push("n.country_code = ?");
    args.push(String(params.country).toUpperCase());
  }
  if (params.noticeType) {
    where.push("COALESCE(n.procurement_type_raw, CAST(n.procurement_type AS CHAR)) = ?");
    args.push(String(params.noticeType));
  }
  if (params.deadlineFrom) {
    where.push("n.deadline_at >= ?");
    args.push(toBeijingUnixTs(params.deadlineFrom, "00:00:00"));
  }
  if (params.deadlineTo) {
    where.push("n.deadline_at <= ?");
    args.push(toBeijingUnixTs(params.deadlineTo, "23:59:59"));
  }
  if (params.keyword) {
    where.push("n.title_orig LIKE ?");
    args.push(`%${params.keyword}%`);
  }
  return { sql: where.join(" AND "), args };
}

function toEngineeringRow(v: OpportunityViewRow, tier: "basic" | "pro"): EngineeringRow {
  const row: EngineeringRow = {
    id: v.id,
    title: v.title,
    reference: v.reference,
    notice_type: v.notice_type,
    agency: v.agency,
    agency_full: v.agency_full,
    country: v.country,
    published_date: v.published_date,
    deadline: v.deadline,
    deadline_ts: v.deadline_ts,
    estimated_value: v.estimated_value,
    industry: v.industry,
    status: v.status,
    priority: v.priority,
    source_notice_id: v.source_notice_id,
  };
  if (tier === "pro") {
    row.description = v.description;
    row.description_cn = v.description_cn;
    row.bid_overview = v.bid_overview;
    row.supplier_conditions = v.supplier_conditions;
    row.eligibility = v.eligibility;
    row.technical_hurdles = v.technical_hurdles;
    row.ai_products = v.ai_products;
    row.ai_analysis = v.ai_analysis;
    row.contacts = v.contacts;
    row.beneficiary_countries = v.beneficiary_countries;
    row.registration_level = v.registration_level == null ? null : String(v.registration_level);
    row.source_url = v.source_url;
  }
  return row;
}

export async function queryEngineeringList(
  dbPool: Pool,
  params: EngineeringListParams,
  tier: "basic" | "pro",
): Promise<EngineeringListResult> {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
  const { sql: whereSql, args } = whereFor(params);
  const [countRows] = await dbPool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM notice n WHERE ${whereSql}`,
    args,
  );
  const total = Number(countRows[0]?.total ?? 0);
  const [idRows] = await dbPool.query<RowDataPacket[]>(
    `SELECT n.id FROM notice n WHERE ${whereSql}
      ORDER BY n.first_fetched_at DESC, n.id DESC LIMIT ? OFFSET ?`,
    [...args, limit, (page - 1) * limit],
  );
  const views = (await Promise.all(
    (idRows as Array<{ id: number }>).map((r) => loadOpportunityViewById(dbPool, Number(r.id))),
  )).filter((v): v is OpportunityViewRow => !!v);
  return {
    total,
    page,
    limit,
    items: engineeringItemViewsOf(views.map((v) => toEngineeringRow(v, tier))),
  };
}

export async function queryEngineeringDetail(
  dbPool: Pool,
  opportunityId: number,
): Promise<EngineeringItemView | null> {
  const view = await loadOpportunityViewById(dbPool, opportunityId);
  if (!view) return null;
  return engineeringItemViewOf(toEngineeringRow(view, "pro"));
}

export async function getEngineeringStats(dbPool: Pool): Promise<EngineeringStatsView> {
  const [rows] = await dbPool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total_count,
            COUNT(DISTINCT n.country_code) AS country_count,
            FROM_UNIXTIME(MIN(NULLIF(n.published_at, 0))) AS earliest_date,
            FROM_UNIXTIME(MAX(NULLIF(n.published_at, 0))) AS latest_date
       FROM notice n
      WHERE n.is_opportunity = 1
        AND n.procurement_category = 2
        AND n.lifecycle = 1`,
  );
  const fallback: EngineeringStatsRow = { total_count: 0, country_count: 0, earliest_date: null, latest_date: null };
  return engineeringStatsViewOf((rows[0] ?? fallback) as unknown as EngineeringStatsRow);
}

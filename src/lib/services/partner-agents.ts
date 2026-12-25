/**
 * 国家行业代理目录（主站只读门户侧的表）
 *
 * 板块单位 = 国家 / 地区 + ISIC Rev.5 行业大类（Division）。
 * 数据源（同一个 crm 库）：
 *  - demand_boards：scope_type='industry'；active = 已入驻行业代理，pending_review = 审核中
 *  - partner_accounts：代理机构 / 联系人（由门户入驻）
 *  - partner_demands：已发布采购需求数（当前需求审核未接，公开计数暂按 status='published'）
 *
 * 主站不做申请和审核，只展示并链接到子站申请。
 */
import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db/pool";
import { COUNTRY_CODES } from "@/shared/constants/countries";
import { findIsicDivision } from "@/shared/data/isicDivisions";

export type CountryAgentStatus = "open" | "pending" | "active" | "unavailable";

export interface CountryIndustryAgent {
  boardId: string;
  code: string;
  nameZh: string;
  nameEn: string;
  status: CountryAgentStatus;
  agentName: string | null;
  agentOrg: string | null;
  since: string | null;
  demandCount: number;
}

export interface CountryAgentCard {
  code: string;
  name: string;
  /** 国家级汇总状态：有 active → active；否则有 pending → pending；否则无记录 → open；否则 unavailable */
  status: CountryAgentStatus;
  activeCount: number;
  pendingCount: number;
  demandCount: number;
  industries: CountryIndustryAgent[];
}

export interface CountryAgentSummary {
  total: number;
  active: number;
  open: number;
  pending: number;
}

let regionNames: Intl.DisplayNames | null = null;
try {
  regionNames = new Intl.DisplayNames(["zh-CN"], { type: "region" });
} catch {
  regionNames = null;
}

function countryName(code: string): string {
  try {
    return regionNames?.of(code) || code;
  } catch {
    return code;
  }
}

interface DirectoryRow extends RowDataPacket {
  board_id: string;
  country_code: string;
  industry_code: string | null;
  board_status: string;
  agent_name: string | null;
  agent_org: string | null;
  since: string | null;
  demand_count: number | string;
}

function toIndustryAgent(row: DirectoryRow): CountryIndustryAgent {
  const div = findIsicDivision(row.industry_code);
  const status: CountryAgentStatus =
    row.board_status === "active" ? "active" : row.board_status === "pending_review" ? "pending" : "unavailable";
  return {
    boardId: row.board_id,
    code: row.industry_code || "",
    nameZh: div?.nameZh || row.industry_code || "—",
    nameEn: div?.nameEn || "",
    status,
    agentName: status === "active" ? row.agent_name || null : null,
    agentOrg: status === "active" ? row.agent_org || null : null,
    since: status === "active" ? row.since || null : null,
    demandCount: status === "active" ? Number(row.demand_count) || 0 : 0,
  };
}

function countryCard(code: string, rows: DirectoryRow[]): CountryAgentCard {
  const industries = rows.map(toIndustryAgent).sort((a, b) => {
    const order: Record<CountryAgentStatus, number> = { active: 0, pending: 1, open: 2, unavailable: 3 };
    return order[a.status] - order[b.status] || a.nameZh.localeCompare(b.nameZh, "zh-CN");
  });
  const activeCount = industries.filter((i) => i.status === "active").length;
  const pendingCount = industries.filter((i) => i.status === "pending").length;
  const status: CountryAgentStatus =
    activeCount > 0 ? "active" : pendingCount > 0 ? "pending" : industries.length === 0 ? "open" : "unavailable";
  return {
    code,
    name: countryName(code),
    status,
    activeCount,
    pendingCount,
    demandCount: industries.reduce((sum, i) => sum + i.demandCount, 0),
    industries,
  };
}

async function loadIndustryBoardRows(countryCode?: string): Promise<DirectoryRow[]> {
  const db = getPool();
  const params: unknown[] = [];
  let countryFilter = "";
  if (countryCode) {
    countryFilter = " AND b.country_code = ?";
    params.push(countryCode);
  }
  const [rows] = await db.query<DirectoryRow[]>(
    `SELECT b.id AS board_id, b.country_code, b.industry_code, b.status AS board_status,
            a.name AS agent_name, a.org AS agent_org,
            DATE_FORMAT(b.updated_at, '%Y-%m-%d') AS since,
            COALESCE(d.n, 0) AS demand_count
       FROM demand_boards b
       LEFT JOIN partner_accounts a ON a.id = b.created_by_account_id
       LEFT JOIN (
         SELECT board_id, COUNT(*) AS n
           FROM partner_demands
          WHERE status = 'published'
          GROUP BY board_id
       ) d ON d.board_id = b.id
      WHERE b.scope_type = 'industry'
        AND b.status IN ('active', 'pending_review', 'rejected', 'paused', 'retired')${countryFilter}`,
    params
  );
  return rows;
}

/** 公开国家行业代理目录：全部 ISO 国家/地区 + 当前行业代理状态，空国家也可被看到。 */
export async function listCountryAgentDirectory(): Promise<{
  countries: CountryAgentCard[];
  summary: CountryAgentSummary;
}> {
  const rows = await loadIndustryBoardRows();
  const rowsByCountry = new Map<string, DirectoryRow[]>();
  for (const row of rows) {
    const key = String(row.country_code).toUpperCase();
    const list = rowsByCountry.get(key) || [];
    list.push(row);
    rowsByCountry.set(key, list);
  }

  const countries = COUNTRY_CODES.map((code) => countryCard(code, rowsByCountry.get(code) || [])).sort((a, b) => {
    const order: Record<CountryAgentStatus, number> = { active: 0, pending: 1, open: 2, unavailable: 3 };
    return order[a.status] - order[b.status] || a.name.localeCompare(b.name, "zh-CN");
  });

  return {
    countries,
    summary: {
      total: countries.length,
      active: countries.filter((c) => c.status === "active").length,
      open: countries.filter((c) => c.status === "open").length,
      pending: countries.filter((c) => c.status === "pending").length,
    },
  };
}

export interface CountryAgentDemandCard {
  id: number;
  title: string;
  category: string;
  buyerName: string;
  deadline: string;
  updatedAt: string;
  industryName: string;
}

export interface CountryAgentDetail {
  card: CountryAgentCard;
  demands: CountryAgentDemandCard[];
}

/** 单个国家行业代理详情：行业代理列表 + 已发布采购需求（没有就是空态，主站不展示未审核内容）。 */
export async function getCountryAgentDetail(code: string): Promise<CountryAgentDetail | null> {
  const cc = code.toUpperCase();
  if (!(COUNTRY_CODES as readonly string[]).includes(cc)) return null;

  const rows = await loadIndustryBoardRows(cc);
  const card = countryCard(cc, rows);
  if (card.industries.length === 0) return { card, demands: [] };

  const db = getPool();
  const [demandRows] = await db.query<
    (RowDataPacket & {
      id: number;
      title: string;
      category: string;
      buyer_name: string;
      deadline: string;
      updated_at: string;
      board_name: string;
      industry_code: string | null;
    })[]
  >(
    `SELECT d.id, d.title, d.category, d.buyer_name,
            DATE_FORMAT(d.deadline, '%Y-%m-%d') AS deadline,
            DATE_FORMAT(d.updated_at, '%Y-%m-%d') AS updated_at,
            b.name AS board_name, b.industry_code
       FROM partner_demands d
       JOIN demand_boards b ON b.id = d.board_id
      WHERE b.country_code = ? AND b.scope_type = 'industry' AND b.status = 'active' AND d.status = 'published'
      ORDER BY d.updated_at DESC, d.id DESC
      LIMIT 50`,
    [cc]
  );
  const demands = demandRows.map((d) => {
    const div = findIsicDivision(d.industry_code);
    return {
      id: Number(d.id),
      title: d.title,
      category: d.category,
      buyerName: d.buyer_name,
      deadline: d.deadline,
      updatedAt: d.updated_at,
      industryName: div?.nameZh || d.board_name,
    };
  });

  return { card, demands };
}

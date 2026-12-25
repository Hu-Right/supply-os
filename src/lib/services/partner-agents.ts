/**
 * 国家代理目录（主站只读门户侧的表）
 *
 * 数据源（同一个 crm 库）：
 *  - demand_boards：scope_type='country'，status='active' 即已入驻国家代理；pending_review 为审核中
 *  - partner_accounts：代理机构 / 联系人（由门户入驻）
 *  - partner_demands：已发布采购需求数（当前需求审核未接，公开计数暂按 status='published'）
 *
 * 主站不做申请和审核，只展示「已入驻 / 空位」并链接到子站申请。
 */
import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db/pool";
import { COUNTRY_CODES } from "@/shared/constants/countries";

export type CountryAgentStatus = "open" | "pending" | "active" | "unavailable";

export interface CountryAgentCard {
  code: string;
  name: string;
  status: CountryAgentStatus;
  agentName: string | null;
  agentOrg: string | null;
  since: string | null;
  demandCount: number;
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
  country_code: string;
  board_status: string;
  agent_name: string | null;
  agent_org: string | null;
  since: string | null;
  demand_count: number | string;
}

/** 公开国家代理目录：全部 ISO 国家/地区 + 当前代理状态，空位也可被看到。 */
export async function listCountryAgentDirectory(): Promise<{
  countries: CountryAgentCard[];
  summary: CountryAgentSummary;
}> {
  const db = getPool();
  const [rows] = await db.query<DirectoryRow[]>(
    `SELECT b.country_code, b.status AS board_status,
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
      WHERE b.scope_type = 'country'
        AND b.status IN ('active', 'pending_review', 'rejected', 'paused', 'retired')`
  );
  const byCode = new Map(rows.map((r) => [String(r.country_code).toUpperCase(), r]));

  const countries: CountryAgentCard[] = COUNTRY_CODES.map((code) => {
    const row = byCode.get(code);
    let status: CountryAgentStatus = "open";
    if (row) {
      if (row.board_status === "active") status = "active";
      else if (row.board_status === "pending_review") status = "pending";
      else status = "unavailable";
    }
    return {
      code,
      name: countryName(code),
      status,
      agentName: status === "active" ? row?.agent_name || null : null,
      agentOrg: status === "active" ? row?.agent_org || null : null,
      since: status === "active" ? row?.since || null : null,
      demandCount: status === "active" ? Number(row?.demand_count) || 0 : 0,
    };
  }).sort((a, b) => {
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
}

export interface CountryAgentDetail {
  card: CountryAgentCard;
  demands: CountryAgentDemandCard[];
}

/** 单个国家代理板块详情：代理信息 + 已发布的采购需求（没有就是空态，主站不展示未审核内容）。 */
export async function getCountryAgentDetail(code: string): Promise<CountryAgentDetail | null> {
  const cc = code.toUpperCase();
  if (!(COUNTRY_CODES as readonly string[]).includes(cc)) return null;

  const db = getPool();
  const [rows] = await db.query<
    (RowDataPacket & {
      id: string;
      status: string;
      agent_name: string | null;
      agent_org: string | null;
      since: string | null;
      demand_count: number | string;
    })[]
  >(
    `SELECT b.id, b.status, a.name AS agent_name, a.org AS agent_org,
            DATE_FORMAT(b.updated_at, '%Y-%m-%d') AS since,
            (SELECT COUNT(*) FROM partner_demands d WHERE d.board_id = b.id AND d.status = 'published') AS demand_count
       FROM demand_boards b
       LEFT JOIN partner_accounts a ON a.id = b.created_by_account_id
      WHERE b.country_code = ? AND b.scope_type = 'country'
      LIMIT 1`,
    [cc]
  );
  const row = rows[0];
  const status: CountryAgentStatus = !row
    ? "open"
    : row.status === "active"
      ? "active"
      : row.status === "pending_review"
        ? "pending"
        : "unavailable";

  const card: CountryAgentCard = {
    code: cc,
    name: countryName(cc),
    status,
    agentName: status === "active" ? row?.agent_name || null : null,
    agentOrg: status === "active" ? row?.agent_org || null : null,
    since: status === "active" ? row?.since || null : null,
    demandCount: status === "active" ? Number(row?.demand_count) || 0 : 0,
  };

  let demands: CountryAgentDemandCard[] = [];
  if (status === "active" && row) {
    const [demandRows] = await db.query<
      (RowDataPacket & {
        id: number;
        title: string;
        category: string;
        buyer_name: string;
        deadline: string;
        updated_at: string;
      })[]
    >(
      `SELECT d.id, d.title, d.category, d.buyer_name,
              DATE_FORMAT(d.deadline, '%Y-%m-%d') AS deadline,
              DATE_FORMAT(d.updated_at, '%Y-%m-%d') AS updated_at
         FROM partner_demands d
        WHERE d.board_id = ? AND d.status = 'published'
        ORDER BY d.updated_at DESC, d.id DESC
        LIMIT 50`,
      [row.id]
    );
    demands = demandRows.map((d) => ({
      id: Number(d.id),
      title: d.title,
      category: d.category,
      buyerName: d.buyer_name,
      deadline: d.deadline,
      updatedAt: d.updated_at,
    }));
  }

  return { card, demands };
}

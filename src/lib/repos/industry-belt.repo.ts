/**
 * 产业带名录数据访问层（只读）
 * Industry Belt Repository
 *
 * @module lib/repos/industry-belt.repo
 * @description 产业带（国家级产业集群口径）门户读层：名录分页/详情、带下供应商、
 *              卡片侧的批量归属装配。写路径不在此（名录与归属由种子脚本导入，
 *              平台不提供管理端），全部查询只读。
 *              供应商行投影与目录口径保持一致（company <> '测试' AND
 *              info_review_status = 'reviewed'），避免名录页与 /supplier 列表两套口径。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { escapeLikeWildcard } from "../utils/normalize";
import { attachCertificationText } from "./certification-text";
import type { SupplierDirectoryRow } from "./suppliers";

/** 公开面名录枚举（认定级别走 BELT_PROGRAM_LEVEL 派生，不落库）：
 *  1=国家先进制造业集群 2=中小企业特色产业集群（均国家级）
 *  3=省级先进制造业集群 4=省级中小企业特色产业集群（省级，5+ 预留） */
export const BELT_PROGRAMS = new Set([1, 2, 3, 4]);

/** 名录体系 → 认定级别（国家级/省级）。级别是 program 的派生属性，不单独落库。 */
export type BeltProgramLevel = "national" | "province";
export const BELT_PROGRAM_LEVEL: Record<number, BeltProgramLevel> = {
  1: "national",
  2: "national",
  3: "province",
  4: "province",
};

/** 名录字典行（industry_belt） */
export interface IndustryBeltRow {
  id: number;
  name: string;
  program: number;
  batch: string | null;
  province: string | null;
  city: string | null;
  industry_summary: string | null;
  /** UGT-I 行业码数组（JSON 列，读侧归一为数组） */
  industry_codes: string[] | null;
  status: number;
  sort: number;
  /** 归属供应商数（子查询装配，非表列） */
  supplier_count: number;
}

/** 供应商侧的产业带简述（卡片/详情装配用，带认定级别） */
export interface SupplierBeltBrief {
  id: number;
  name: string;
  /** 认定级别（program 派生）：national / province */
  level: BeltProgramLevel;
}

/** mysql2 对 JSON 列可能返回 string 也可能已解析；归一为 string[] */
function parseJsonCodes(raw: unknown): string[] | null {
  if (raw == null) return null;
  let arr: unknown = raw;
  if (typeof arr === "string") {
    try {
      arr = JSON.parse(arr);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(arr)) return null;
  const codes = arr.map((c) => String(c ?? "").trim()).filter(Boolean);
  return codes.length > 0 ? codes : null;
}

function toBeltRow(row: RowDataPacket): IndustryBeltRow {
  return {
    id: Number(row.id),
    name: String(row.name ?? ""),
    program: Number(row.program ?? 0),
    batch: row.batch == null ? null : String(row.batch),
    province: row.province == null ? null : String(row.province),
    city: row.city == null ? null : String(row.city),
    industry_summary: row.industry_summary == null ? null : String(row.industry_summary),
    industry_codes: parseJsonCodes(row.industry_codes),
    status: Number(row.status ?? 0),
    sort: Number(row.sort ?? 0),
    supplier_count: Number(row.supplier_count ?? 0),
  };
}

const BELT_SELECT = `SELECT b.id, b.name, b.program, b.batch, b.province, b.city, b.industry_summary, b.industry_codes, b.status, b.sort,
        (SELECT COUNT(*) FROM supplier_belt_rel r
           JOIN supplier s ON s.id = r.supplier_id
          WHERE r.belt_id = b.id AND s.company <> '测试' AND s.info_review_status = 'reviewed') AS supplier_count`;

export class IndustryBeltRepo {
  constructor(private pool: Pool) {}

  /** 名录分页：只出启用带（公开面不消费停用行）；program 非法值静默丢弃（等同不筛选）；
   *  level 按认定级别归组（national = program 1/2，province = program 3/4），与 program AND 交集 */
  async listBelts(params: {
    limit: number;
    offset: number;
    program?: number;
    level?: BeltProgramLevel;
    province?: string;
    keyword?: string;
  }): Promise<{ items: IndustryBeltRow[]; total: number }> {
    const { limit, offset, program, level, province, keyword } = params;
    const conditions: string[] = ["b.status = 1"];
    const values: unknown[] = [];
    if (program && BELT_PROGRAMS.has(program)) {
      conditions.push("b.program = ?");
      values.push(program);
    }
    if (level) {
      const progs = Object.entries(BELT_PROGRAM_LEVEL)
        .filter(([, lv]) => lv === level)
        .map(([p]) => Number(p));
      if (progs.length > 0) {
        conditions.push(`b.program IN (${progs.map(() => "?").join(",")})`);
        values.push(...progs);
      }
    }
    if (province) {
      conditions.push("b.province = ?");
      values.push(province);
    }
    if (keyword) {
      // 名录关键词同时搜带名与主导产业；L-BIZ-1 同款：转义 LIKE 通配符
      conditions.push("(b.name LIKE ? OR b.industry_summary LIKE ?)");
      const kw = `%${escapeLikeWildcard(keyword)}%`;
      values.push(kw, kw);
    }
    const whereSql = conditions.join(" AND ");
    const [countResult, pageResult] = await Promise.all([
      this.pool.query(`SELECT COUNT(*) AS total FROM industry_belt b WHERE ${whereSql}`, values),
      this.pool.query(
        `${BELT_SELECT} FROM industry_belt b WHERE ${whereSql} ORDER BY b.sort ASC, b.program ASC, b.id ASC LIMIT ? OFFSET ?`,
        [...values, limit, offset],
      ),
    ]);
    const total = Number((countResult[0] as RowDataPacket[])[0]?.total ?? 0);
    const items = (pageResult[0] as RowDataPacket[]).map(toBeltRow);
    return { items, total };
  }

  /** 带详情（启用行；停用带对公开面等同不存在，返回 null → 404） */
  async findById(id: number): Promise<IndustryBeltRow | null> {
    const [rows] = await this.pool.query(`${BELT_SELECT} FROM industry_belt b WHERE b.id = ? AND b.status = 1 LIMIT 1`, [id]);
    const row = (rows as RowDataPacket[])[0];
    return row ? toBeltRow(row) : null;
  }

  /** 全量启用带（产业集群地图数据源；一省多带聚合在服务层做） */
  async listEnabledWithCounts(): Promise<IndustryBeltRow[]> {
    const [rows] = await this.pool.query(`${BELT_SELECT} FROM industry_belt b WHERE b.status = 1 ORDER BY b.program ASC, b.id ASC`);
    return (rows as RowDataPacket[]).map(toBeltRow);
  }

  /** 名录出现过的省份（筛选项；启用行去重） */
  async listProvinces(): Promise<string[]> {
    const [rows] = await this.pool.query(
      `SELECT DISTINCT b.province FROM industry_belt b WHERE b.status = 1 AND b.province IS NOT NULL AND b.province <> '' ORDER BY b.province ASC`,
    );
    return (rows as RowDataPacket[]).map((r) => String(r.province)).filter(Boolean);
  }

  /** 全量统计（名录页统计条 + 省份入口）：启用带数、覆盖供应商（去重）、按名录/级别/省份分布 */
  async stats(): Promise<{
    beltTotal: number;
    coveredSuppliers: number;
    byProgram: Record<number, number>;
    byLevel: Record<BeltProgramLevel, number>;
    byProvince: Record<string, number>;
  }> {
    const [beltRows, coveredRows, provinceRows] = await Promise.all([
      this.pool.query(`SELECT b.program, COUNT(*) AS n FROM industry_belt b WHERE b.status = 1 GROUP BY b.program`),
      this.pool.query(`SELECT COUNT(DISTINCT r.supplier_id) AS n FROM supplier_belt_rel r
        JOIN industry_belt b ON b.id = r.belt_id
        JOIN supplier s ON s.id = r.supplier_id
       WHERE b.status = 1 AND s.company <> '测试' AND s.info_review_status = 'reviewed'`),
      this.pool.query(
        `SELECT b.province, COUNT(*) AS n FROM industry_belt b
          WHERE b.status = 1 AND b.province IS NOT NULL AND b.province <> ''
          GROUP BY b.province ORDER BY n DESC`,
      ),
    ]);
    const byProgram: Record<number, number> = {};
    let beltTotal = 0;
    for (const row of beltRows[0] as RowDataPacket[]) {
      const program = Number(row.program);
      const n = Number(row.n ?? 0);
      byProgram[program] = n;
      beltTotal += n;
    }
    const byLevel: Record<BeltProgramLevel, number> = { national: 0, province: 0 };
    for (const [program, n] of Object.entries(byProgram)) {
      const lv = BELT_PROGRAM_LEVEL[Number(program)];
      if (lv) byLevel[lv] += n;
    }
    const byProvince: Record<string, number> = {};
    for (const row of provinceRows[0] as RowDataPacket[]) {
      const province = String(row.province ?? "").trim();
      if (province) byProvince[province] = Number(row.n ?? 0);
    }
    return { beltTotal, coveredSuppliers: Number((coveredRows[0] as RowDataPacket[])[0]?.n ?? 0), byProgram, byLevel, byProvince };
  }

  /**
   * 带下供应商分页：目录展示口径同款过滤（测试公司与未过审不进公开名录）。
   * 投影与 listDirectoryPaginated 的页查询保持一致，复用卡片装配。
   */
  async listSuppliersByBelt(beltId: number, limit: number, offset: number): Promise<{ items: SupplierDirectoryRow[]; total: number }> {
    const conditions = [
      "r.belt_id = ?",
      "s.company <> '测试'",
      "s.info_review_status = 'reviewed'",
    ];
    const values: unknown[] = [beltId];
    const whereSql = conditions.join(" AND ");
    const [countResult, pageResult] = await Promise.all([
      this.pool.query(
        `SELECT COUNT(*) AS total FROM supplier_belt_rel r JOIN supplier s ON s.id = r.supplier_id WHERE ${whereSql}`,
        values,
      ),
      this.pool.query(
        `SELECT s.id, s.company, s.country, s.country_code, s.region_code, s.contact, s.phone, s.email, s.products, s.industry_code,
                s.data_quality_score
         FROM supplier_belt_rel r
         JOIN supplier s ON s.id = r.supplier_id
         WHERE ${whereSql}
         ORDER BY r.id DESC
         LIMIT ? OFFSET ?`,
        [...values, limit, offset],
      ),
    ]);
    const total = Number((countResult[0] as RowDataPacket[])[0]?.total ?? 0);
    const rows = pageResult[0] as RowDataPacket[];
    await attachCertificationText(this.pool, rows as SupplierDirectoryRow[]);
    return { items: rows as SupplierDirectoryRow[], total };
  }

  /**
   * 批量装配：本页供应商 → 归属产业带简述（启用带，名录序，带认定级别）。
   * 没有任何归属时一条 SQL 都不发（空 Map 直接返回）。
   */
  async beltsBySupplierIds(ids: ReadonlyArray<number>): Promise<Map<number, SupplierBeltBrief[]>> {
    const out = new Map<number, SupplierBeltBrief[]>();
    const clean = [...new Set(ids.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0))];
    if (clean.length === 0) return out;
    const [rows] = await this.pool.query(
      `SELECT r.supplier_id, b.id, b.name, b.program
         FROM supplier_belt_rel r
         JOIN industry_belt b ON b.id = r.belt_id
        WHERE b.status = 1 AND r.supplier_id IN (${clean.map(() => "?").join(",")})
        ORDER BY r.supplier_id ASC, b.program ASC, b.id ASC`,
      clean,
    );
    for (const row of rows as RowDataPacket[]) {
      const supplierId = Number(row.supplier_id);
      const list = out.get(supplierId) ?? [];
      list.push({
        id: Number(row.id),
        name: String(row.name ?? ""),
        level: BELT_PROGRAM_LEVEL[Number(row.program)] ?? "national",
      });
      out.set(supplierId, list);
    }
    return out;
  }
}


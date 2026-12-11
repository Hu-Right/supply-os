/**
 * 产业带名录编排（server-only）
 * Industry Belt Orchestration
 *
 * @module lib/services/industry-belt
 * @description 产业带（国家级产业集群口径）门户读编排：名录分页 / 带详情 /
 *              带下供应商 / 统计条。独立成文件而不并入 suppliers-directory：
 *              产业带是名录维度（industry_belt + supplier_belt_rel），不是供应商行本身。
 *              视图装配走 beltViewOf（命名红线② ViewOf 族）；供应商行视图复用
 *              toSupplierListView（与 /supplier 列表同一出口，口径零漂移）。
 */
import "server-only";
import type { Supplier } from "../types/supplier";
import type { IndustryBeltRow, BeltProgramLevel } from "../repos/industry-belt.repo";
import { BELT_PROGRAM_LEVEL } from "../repos/industry-belt.repo";
import { getContext } from "../db/context";
import { toSupplierListView } from "./suppliers-directory";

/** 产业带名录视图（camelCase 出口，字段命名红线） */
export interface IndustryBeltView {
  id: number;
  name: string;
  /** 名录：1=国家先进制造业集群 2=中小企业特色产业集群 3/4=省级名录（预留扩展） */
  program: number;
  /** 认定级别（program 派生，见 BELT_PROGRAM_LEVEL） */
  level: BeltProgramLevel;
  batch: string | null;
  province: string | null;
  city: string | null;
  industrySummary: string | null;
  /** 关联 UGT-I 行业码（与行业筛选联动用；可空） */
  industryCodes: string[] | null;
  supplierCount: number;
}

function beltViewOf(row: IndustryBeltRow): IndustryBeltView {
  return {
    id: row.id,
    name: row.name,
    program: row.program,
    level: BELT_PROGRAM_LEVEL[row.program] ?? "national",
    batch: row.batch,
    province: row.province,
    city: row.city,
    industrySummary: row.industry_summary,
    industryCodes: row.industry_codes,
    supplierCount: row.supplier_count,
  };
}

export interface IndustryBeltListOptions {
  page: number;
  pageSize: number;
  /** 名录筛选：1 / 2 / 3 / 4（非法值由调用方丢弃） */
  program?: number;
  /** 认定级别筛选：national = program 1/2，province = program 3/4 */
  level?: BeltProgramLevel;
  province?: string;
  keyword?: string;
}

/** 名录分页（名录页 + /api/industry-belts 共用口径） */
export async function listIndustryBeltsPage(
  opts: IndustryBeltListOptions,
): Promise<{ items: IndustryBeltView[]; total: number; page: number; pageSize: number }> {
  const offset = (opts.page - 1) * opts.pageSize;
  const { items, total } = await getContext().supplier.beltRepo.listBelts({
    limit: opts.pageSize,
    offset,
    program: opts.program,
    level: opts.level,
    province: opts.province,
    keyword: opts.keyword,
  });
  return { items: items.map(beltViewOf), total, page: opts.page, pageSize: opts.pageSize };
}

/** 带详情；不存在（含停用）返回 null → 路由层 404 */
export async function getIndustryBeltDetail(id: number): Promise<IndustryBeltView | null> {
  const row = await getContext().supplier.beltRepo.findById(id);
  return row ? beltViewOf(row) : null;
}

/** 带下供应商分页：供应商行复用目录视图装配（脱敏 / 行业标签 / 产业带归属同口径） */
export async function listBeltSuppliersPage(
  beltId: number,
  page: number,
  pageSize: number,
): Promise<{ items: Supplier[]; total: number; page: number; pageSize: number }> {
  const ctx = getContext();
  const offset = (page - 1) * pageSize;
  const { items, total } = await ctx.supplier.beltRepo.listSuppliersByBelt(beltId, pageSize, offset);
  return {
    items: await toSupplierListView(items, ctx.supplier.industryRepo),
    total,
    page,
    pageSize,
  };
}

/** 名录页统计条：启用带数 / 覆盖供应商（去重）/ 按级别与省份分布 */
export async function getIndustryBeltStats(): Promise<{
  beltTotal: number;
  coveredSuppliers: number;
  byProgram: Record<string, number>;
  byLevel: Record<string, number>;
  byProvince: Record<string, number>;
}> {
  const { beltTotal, coveredSuppliers, byProgram, byLevel, byProvince } = await getContext().supplier.beltRepo.stats();
  return {
    beltTotal,
    coveredSuppliers,
    byProgram: Object.fromEntries(Object.entries(byProgram).map(([k, v]) => [String(k), v])),
    byLevel: { national: byLevel.national, province: byLevel.province },
    byProvince,
  };
}

/** 名录出现过的省份（筛选下拉） */
export async function listBeltProvinces(): Promise<string[]> {
  return getContext().supplier.beltRepo.listProvinces();
}

/** 产业集群地图数据：全部启用带（含归属供应商数），一省多带聚合由前端做 */
export async function getBeltMapData(): Promise<{ clusters: IndustryBeltView[] }> {
  const rows = await getContext().supplier.beltRepo.listEnabledWithCounts();
  return { clusters: rows.map(beltViewOf) };
}

/** 地图瘦身视图：省聚合/下钻面板够用的字段，RSC 直出量远小于完整名录视图 */
export interface BeltMapPointView {
  id: number;
  name: string;
  level: BeltProgramLevel;
  province: string | null;
  city: string | null;
  supplierCount: number;
}

function beltPointOf(row: IndustryBeltRow): BeltMapPointView {
  return {
    id: row.id,
    name: row.name,
    level: BELT_PROGRAM_LEVEL[row.program] ?? "national",
    province: row.province,
    city: row.city,
    supplierCount: row.supplier_count,
  };
}

/** 供应商页地图数据：全部启用带瘦身条目（与 getBeltMapData 同源不同形） */
export async function getBeltMapPoints(): Promise<BeltMapPointView[]> {
  const rows = await getContext().supplier.beltRepo.listEnabledWithCounts();
  return rows.map(beltPointOf);
}

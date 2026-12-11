/**
 * 产业带 API 调用（客户端）
 * Industry Belt API Calls
 *
 * @module features/industry-belt/api
 * @description 产业带名录页 / 带详情页的网络请求：名录分页、带详情、带下供应商分页。
 *              响应实体字段 camelCase（服务端已做视图映射）。
 */
import type { Supplier } from "@/types";
import { api, apiCached } from "@/core/http";

/** 认定级别（服务端按 program 派生，见 BELT_PROGRAM_LEVEL） */
export type BeltLevel = "national" | "province";

/** 产业带名录条目 */
export interface IndustryBeltItem {
  id: number;
  name: string;
  /** 名录：1=国家先进制造业集群 2=中小企业特色产业集群 3/4=省级名录（预留扩展） */
  program: number;
  /** 认定级别：national / province */
  level: BeltLevel;
  batch: string | null;
  province: string | null;
  city: string | null;
  industrySummary: string | null;
  industryCodes: string[] | null;
  /** 归属供应商数 */
  supplierCount: number;
}

/** 供应商页地图直出的瘦身条目（省聚合/下钻面板够用，不带名录详情长字段） */
export interface BeltMapPoint {
  id: number;
  name: string;
  /** 认定级别：national / province */
  level: BeltLevel;
  province: string | null;
  city: string | null;
  /** 归属供应商数 */
  supplierCount: number;
}

/** 名录分页响应 */
export interface IndustryBeltPageResult {
  items: IndustryBeltItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** 名录分页参数 */
export interface IndustryBeltListParams {
  page: number;
  pageSize?: number;
  /** 名录筛选：1 / 2 / 3 / 4 */
  program?: number;
  /** 认定级别筛选：national / province */
  level?: BeltLevel;
  province?: string;
  /** 关键词：同时搜带名与主导产业 */
  q?: string;
}

/** 名录分页查询（GET /api/industry-belts） */
export async function fetchIndustryBelts(params: IndustryBeltListParams): Promise<IndustryBeltPageResult> {
  const searchParams = new URLSearchParams();
  searchParams.set("page", String(params.page));
  if (params.pageSize) searchParams.set("pageSize", String(params.pageSize));
  if (params.program) searchParams.set("program", String(params.program));
  if (params.level) searchParams.set("level", params.level);
  if (params.province) searchParams.set("province", params.province);
  if (params.q) searchParams.set("q", params.q);
  return api<IndustryBeltPageResult>(`/api/industry-belts?${searchParams.toString()}`);
}

/** 带详情（GET /api/industry-belts/[id]；不存在/停用时服务端 404） */
export async function fetchIndustryBelt(id: number): Promise<IndustryBeltItem> {
  return api<IndustryBeltItem>(`/api/industry-belts/${id}`);
}

/** 带下供应商分页响应（belt 为该带详情快照） */
export interface BeltSuppliersResult {
  items: Supplier[];
  total: number;
  page: number;
  pageSize: number;
  belt: IndustryBeltItem;
}

/** 带下供应商分页（GET /api/industry-belts/[id]/suppliers） */
export async function fetchBeltSuppliers(
  id: number,
  params: { page: number; pageSize?: number },
): Promise<BeltSuppliersResult> {
  const searchParams = new URLSearchParams();
  searchParams.set("page", String(params.page));
  if (params.pageSize) searchParams.set("pageSize", String(params.pageSize));
  return api<BeltSuppliersResult>(`/api/industry-belts/${id}/suppliers?${searchParams.toString()}`);
}

/** 全量名录选项（/supplier 的产业带筛选下拉用；10min 客户端缓存，选中项客户端过滤） */
export function fetchIndustryBeltOptions(): Promise<IndustryBeltPageResult> {
  return apiCached<IndustryBeltPageResult>("/api/industry-belts?page=1&pageSize=500");
}

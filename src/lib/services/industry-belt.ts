/**
 * 产业集群地图数据编排（server-only）
 *
 * @module lib/services/industry-belt
 * @description /industry-belt 页面已下线（2026-12-12），服务只保留供应商页地图下钻所需的
 *              全量启用集群瘦身条目；集群详情/分页/统计随页面一并删除。
 */
import "server-only";
import type { IndustryBeltRow, BeltProgramLevel } from "../repos/industry-belt.repo";
import { BELT_PROGRAM_LEVEL } from "../repos/industry-belt.repo";
import { getContext } from "../db/context";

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

/** 供应商页地图数据：全部启用带瘦身条目 */
export async function getBeltMapPoints(): Promise<BeltMapPointView[]> {
  const rows = await getContext().supplier.beltRepo.listEnabledWithCounts();
  return rows.map(beltPointOf);
}

/**
 * 产业集群条目的前端类型（地图下钻用）
 *
 * @module features/industry-belt/api
 * @description /industry-belt 页面已下线（2026-12-12），这里只保留供应商页地图下钻
 *              所需的最小类型；集群数据由 RSC 直出，不再有客户端名录/详情请求。
 */

/** 认定级别（服务端按 program 派生） */
export type BeltLevel = "national" | "province";

/** 供应商页地图直出的瘦身条目（省聚合/下钻面板够用） */
export interface BeltMapPoint {
  id: number;
  name: string;
  level: BeltLevel;
  province: string | null;
  city: string | null;
  /** 归属供应商数 */
  supplierCount: number;
}

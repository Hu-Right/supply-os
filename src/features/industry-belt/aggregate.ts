/**
 * 产业集群地图的省份聚合（共享工具）
 * Belt Province Aggregation
 *
 * @module features/industry-belt/aggregate
 * @description 地图页与供应商页共用的一份聚合口径：省份 → 集群数 / 国家级数，
 *              兵团无独立几何并入新疆，province 为空的跨省集群不入图只计数提示。
 */
/** 跨省集群的归属键（不入图，仅计数提示） */
export const BELT_CROSS_KEY = "跨省/待补充";
/** 兵团无独立几何，面板与着色都并入新疆 */
export const BELT_XINJIANG = "新疆维吾尔自治区";
export const BELT_BINGTUAN = "新疆生产建设兵团";

/** 聚合输入：只需省份与级别（名录条目与瘦身地图点均满足） */
export interface BeltAggregatable {
  province: string | null;
  level: "national" | "province";
}

export interface BeltProvinceAggregation {
  /** 省份全名 → 集群数（兵团已并入新疆，不含跨省） */
  countsByProvince: Record<string, number>;
  /** 省份全名 → 国家级集群数（兵团已并入新疆） */
  nationalByProvince: Record<string, number>;
  /** 省份排行（集群数降序），供下钻面板的全国层列表 */
  ranking: Array<[string, number]>;
  /** 跨省/待归属集群数（黄色提示条） */
  crossCount: number;
}

export function aggregateBeltsByProvince(items: BeltAggregatable[]): BeltProvinceAggregation {
  const counts: Record<string, number> = {};
  const national: Record<string, number> = {};
  let cross = 0;
  for (const c of items) {
    const prov = c.province || BELT_CROSS_KEY;
    if (prov === BELT_CROSS_KEY) { cross++; continue; }
    counts[prov] = (counts[prov] ?? 0) + 1;
    if (c.level === "national") national[prov] = (national[prov] ?? 0) + 1;
  }
  if (counts[BELT_BINGTUAN]) {
    counts[BELT_XINJIANG] = (counts[BELT_XINJIANG] ?? 0) + (counts[BELT_BINGTUAN] ?? 0);
    national[BELT_XINJIANG] = (national[BELT_XINJIANG] ?? 0) + (national[BELT_BINGTUAN] ?? 0);
    delete counts[BELT_BINGTUAN];
    delete national[BELT_BINGTUAN];
  }
  const ranking = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return { countsByProvince: counts, nationalByProvince: national, ranking, crossCount: cross };
}

/** 省层集群列表：某省的集群（兵团并入新疆），国家级在前、同级按名称排序 */
export function beltsOfProvince<T extends BeltAggregatable & { name?: string }>(
  items: T[],
  province: string,
): T[] {
  return items
    .filter((c) => c.province === province || (province === BELT_XINJIANG && c.province === BELT_BINGTUAN))
    .sort((a, b) => {
      if (a.level !== b.level) return a.level === "national" ? -1 : 1;
      return (a.name ?? "").localeCompare(b.name ?? "");
    });
}

/** 城市聚合（省份已过滤后调用）：城市全名 → 集群数 */
export function aggregateBeltsByCity(items: Array<{ city: string | null }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const c of items) {
    if (c.city) counts[c.city] = (counts[c.city] ?? 0) + 1;
  }
  return counts;
}

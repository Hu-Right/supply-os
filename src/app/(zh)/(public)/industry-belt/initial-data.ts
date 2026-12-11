/**
 * /industry-belt 首屏服务端数据
 *
 * @description 直出名录第一页 + 统计条 + 省份选项，供 AI/爬虫在不执行 JS 时读到
 *              集群名录事实；构建阶段无数据库时返回 undefined。
 */
import "server-only";
import {
  listIndustryBeltsPage,
  getIndustryBeltStats,
  listBeltProvinces,
} from "@/lib/services/industry-belt";
import type { BeltDirectoryInitial } from "@/features/industry-belt";

export async function loadBeltDirectoryInitial(): Promise<BeltDirectoryInitial | undefined> {
  if (process.env.NEXT_PHASE === "phase-production-build") return undefined;
  try {
    const [belts, stats, provinces] = await Promise.all([
      listIndustryBeltsPage({ page: 1, pageSize: 12 }),
      getIndustryBeltStats(),
      listBeltProvinces(),
    ]);
    return { belts: belts.items, total: belts.total, stats, provinces };
  } catch (err) {
    console.error("[industry-belt] 首屏直出取数失败:", (err as Error).message);
    return undefined;
  }
}

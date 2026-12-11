/**
 * /industry-belt/[id] 首屏服务端数据：带详情 + 首屏供应商
 */
import "server-only";
import type { BeltDetailInitial } from "@/features/industry-belt";
import { getIndustryBeltDetail, listBeltSuppliersPage } from "@/lib/services/industry-belt";

/** 带不存在（含停用）返回 undefined → 页面层 notFound */
export async function loadBeltDetailInitial(beltId: number): Promise<BeltDetailInitial | undefined> {
  if (process.env.NEXT_PHASE === "phase-production-build") return undefined;
  try {
    const belt = await getIndustryBeltDetail(beltId);
    if (!belt) return undefined;
    const suppliers = await listBeltSuppliersPage(beltId, 1, 8);
    return { belt, suppliers: suppliers.items, total: suppliers.total };
  } catch (err) {
    console.error("[industry-belt] 详情页直出取数失败:", (err as Error).message);
    return undefined;
  }
}

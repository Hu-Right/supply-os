/**
 * /industry-belt 首屏服务端数据：全部启用带（产业集群地图数据源）
 */
import "server-only";
import type { BeltMapInitial } from "@/features/industry-belt";
import { getBeltMapData } from "@/lib/services/industry-belt";

export async function loadBeltMapInitial(): Promise<BeltMapInitial | undefined> {
  if (process.env.NEXT_PHASE === "phase-production-build") return undefined;
  try {
    const { clusters } = await getBeltMapData();
    return { clusters };
  } catch (err) {
    console.error("[industry-belt] 地图首屏直出取数失败:", (err as Error).message);
    return undefined;
  }
}

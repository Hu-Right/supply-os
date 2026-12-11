/**
 * /supplier 首屏服务端数据
 *
 * @description 直出默认筛选下的第一页供应商 + 产业集群地图瘦身条目（全部启用带），
 *              供 AI/爬虫在不执行 JS 时读到公司名、主营产品、国家等事实，
 *              地图下钻首屏也无需等客户端取数；构建阶段无数据库时返回 undefined。
 *              名录与供应商列表互不拖累：任一取数失败只丢自己的部分。
 */
import "server-only";
import type { Supplier } from "@/types";
import type { BeltMapPointView } from "@/lib/services/industry-belt";
import { listSupplierDirectoryPage } from "@/lib/services/suppliers-directory";
import { getBeltMapPoints } from "@/lib/services/industry-belt";

export interface SupplierInitialData {
  suppliers: Supplier[];
  total: number;
  belts?: BeltMapPointView[];
}

export async function loadSupplierInitial(): Promise<SupplierInitialData | undefined> {
  if (process.env.NEXT_PHASE === "phase-production-build") return undefined;
  try {
    const { items, total } = await listSupplierDirectoryPage({ page: 1, pageSize: 8 });
    // 地图名录失败不拖垮供应商首屏：只在成功时带上 belts
    let belts: BeltMapPointView[] | undefined;
    try {
      belts = await getBeltMapPoints();
    } catch (err) {
      console.error("[supplier] 地图名录直出取数失败:", (err as Error).message);
    }
    return { suppliers: items, total, belts };
  } catch (err) {
    console.error("[supplier] 首屏直出取数失败:", (err as Error).message);
    return undefined;
  }
}

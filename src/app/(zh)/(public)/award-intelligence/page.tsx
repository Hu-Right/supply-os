/**
 * 中标情报 / 买家情报页（骨架）
 * Award Intelligence / Buyer Intelligence Page (Skeleton)
 *
 * @module app/(public)/award-intelligence
 * @description P1 占位页面 — 后续填充采购画像、趋势图、中标商排名等模块。
 *              Placeholder page — to be filled with buyer profile, trend charts, winner rankings.
 */
import type { Metadata } from "next";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import { getPool } from "@/lib/db/pool";
import { getAwardsPageSnapshot, type AwardsPageSnapshot } from "@/lib/services/awards.service";
import PageClient from "./page-client";

export const metadata: Metadata = {
  // 只写页面名（网站名由根 layout 模板拼在首位）；“历史数据变商业情报”等卖点归入 description
  // 2026-12-05：标题改为搜索词口径（词表 L2「中标信息查询平台 / 中标结果查询 / 国际项目中标公告」）
  title: "中标信息查询平台 · 国际中标结果与买家分析",
  description: "国际中标结果查询与买家分析：追踪采购周期、竞争格局与价格趋势，辅助投标决策。",
  openGraph: {
    title: "云境·国际采购平台 | 中标信息查询平台 · 国际中标结果与买家分析",
    description: "追踪买家采购周期、竞争格局与价格趋势，辅助投标决策。",
    url: absoluteUrl("/award-intelligence"),
    type: "website",
    images: [DEFAULT_OG_IMAGE],
  },
  alternates: {
    canonical: absoluteUrl("/award-intelligence"),
    languages: { "x-default": absoluteUrl("/award-intelligence") },
  },
};

/** 快照装载超时：build 期库挂起时下游降级链会把静态生成页面预算撑爆，竞速兜底（同首页口径） */
const SNAPSHOT_TIMEOUT_MS = 8_000;

/** 服务端直出首屏快照；任何失败（含 build 期无库/挂起）降级为 undefined，不阻断渲染 */
async function loadInitialAwards(): Promise<AwardsPageSnapshot | undefined> {
  try {
    return await Promise.race([
      getAwardsPageSnapshot(getPool()),
      new Promise<undefined>((resolve) =>
        setTimeout(() => {
          console.warn(`[awards] 快照装载超过 ${SNAPSHOT_TIMEOUT_MS}ms，降级为客户端取数`);
          resolve(undefined);
        }, SNAPSHOT_TIMEOUT_MS)
      ),
    ]);
  } catch (err) {
    console.warn("[awards] 服务端快照不可用，降级为客户端取数:", (err as Error).message);
    return undefined;
  }
}

export default async function AwardIntelligencePage() {
  const initialAwards = await loadInitialAwards();
  return <PageClient initialAwards={initialAwards} />;
}

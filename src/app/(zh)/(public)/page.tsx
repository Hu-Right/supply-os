/**
 * 新首页（重构版）
 * New Homepage (Restructured)
 *
 * @module app/(public)/page
 * @description 全球公共采购与供应链机会平台首页。
 *              双搜索 Hero + 实时数字墙 + 三栏内容 + 会员升级横幅。
 *              Global public procurement & supply chain opportunity platform homepage.
 *              Dual-search Hero + real-time stats wall + 3-column content + membership banner.
 *              服务端壳按其它公开页同一口径 ISR（revalidate=60），渲染期直出
 *              首页快照（lib/services/home-snapshot）：数字墙/地图初值进静态 HTML，
 *              客户端 hook 接管后续刷新；DB 不可达时降级为「不带初值」。
 */
import type { Metadata } from "next";
import { absoluteUrl } from "@/lib/services/seo/site";
import { getPool } from "@/lib/db/pool";
import {
  getHomeSnapshot,
  getHomeContentSnapshot,
  readPersistedHomeSnapshot,
  type HomeContentSnapshot,
} from "@/lib/services/home-snapshot";
import { buildCountryNameMaps } from "@/lib/services/country/alias-store";
import PageClient from "./page-client";
import type { HomeStatsData } from "@/features/home";

/** 与其它 (public) 页一致：公开页 1 小时 ISR，数字新鲜度由客户端 10 分钟轮询兼顾 */
export const revalidate = 60;

export const metadata: Metadata = {
  // 只写页面名片段：网站名由根 layout 的 title.template 拼在首位
  // 2026-12-05：标题改为搜索词口径（原「全球采购公告与国际招标标讯 · 中国供应商出海平台」
  // 不含「采购信息平台」「商机订阅」等高意图词，见词表 L2）
  title: "全球采购信息平台 · 国际招标公告查询与商机订阅",
  description:
    "聚合联合国、世界银行及各国政府采购公告与国际招标标讯，提供商机检索、商机订阅、准入合规与投标赋能，连接中国优质供应链与全球采购方。",
  alternates: {
    canonical: absoluteUrl("/"),
    languages: {
      "zh-CN": absoluteUrl("/"),
      "x-default": absoluteUrl("/"),
    },
  },
};

/** 快照装载超时（毫秒）：静态生成的页面预算 60s，DB 链路挂起时下游降级链
 *  （meili 探活 → mysql fallback 15s ×重试）会把预算撑爆——异常有 catch，「挂起」没有，
 *  必须竞速兜底（2026-10-31 build 实测：库不可达时首页静态生成 3 次尝试全超时）。 */
const SNAPSHOT_TIMEOUT_MS = 15_000;

function withSnapshotTimeout<T>(p: Promise<T>, label: string): Promise<T | undefined> {
  return Promise.race([
    p,
    new Promise<undefined>((resolve) =>
      setTimeout(() => {
        console.warn(`[${label}] 快照装载超过 ${SNAPSHOT_TIMEOUT_MS}ms，降级为客户端取数`);
        resolve(undefined);
      }, SNAPSHOT_TIMEOUT_MS)
    ),
  ]);
}

/** 服务端直出首页快照；超时/失败时回退最近一份落盘快照，实在没有才降级为客户端取数 */
async function loadInitialHome(): Promise<HomeStatsData | undefined> {
  try {
    const fresh = await withSnapshotTimeout(getHomeSnapshot(getPool()), "home");
    if (fresh) return fresh;
    // 15s 超时：本次查询仍在后台跑，但首屏不能空着——用上一次成功的落盘快照顶上。
    const fallback = await readPersistedHomeSnapshot();
    if (fallback) {
      console.warn(`[home] 快照超时，改用落盘快照直出（asOf=${fallback.asOfISO}）`);
    }
    return fallback ?? undefined;
  } catch (err) {
    console.warn("[home] 服务端快照不可用，尝试落盘快照:", (err as Error).message);
    const fallback = await readPersistedHomeSnapshot();
    return fallback ?? undefined;
  }
}

/** 服务端直出三栏内容快照（内部逐列降级，整体失败则回退客户端取数） */
async function loadInitialContent(): Promise<HomeContentSnapshot | undefined> {
  try {
    return await withSnapshotTimeout(getHomeContentSnapshot(getPool()), "home-content");
  } catch (err) {
    console.warn("[home] 三栏内容快照不可用，降级为客户端取数:", (err as Error).message);
    return undefined;
  }
}

export default async function HomePage() {
  // 三路互不依赖：国名映射只读 alias 快照，没必要等快照/内容取完再查一次库。
  const [initialHome, initialContent, countryMaps] = await Promise.all([
    loadInitialHome(),
    loadInitialContent(),
    // ★ 国名映射 SSR 快照（同 procurement/page.tsx 的水合修复）：alias-store 带 TTL 内存缓存
    buildCountryNameMaps(getPool()),
  ]);
  return (
    <PageClient
      initialHome={initialHome}
      initialContent={initialContent}
      countryMaps={countryMaps}
    />
  );
}

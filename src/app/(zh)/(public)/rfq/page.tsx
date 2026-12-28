// i18n-allow-file: SEO 流程说明区按 ADR-0024 口径固定中文硬编码；交互区文案仍走客户端 i18n
/**
 * RFQ 采购需求发布页
 * RFQ Publish Page
 *
 * @module app/(public)/rfq
 * @description 交互面（主体认证卡 / 发布向导 / 需求广场）由 PageClient 客户端接管；
 *              页面尾部的「流程说明」区由本服务端组件直出——AI 爬虫不执行 JS，
 *              七步发布流程与适用对象必须进 HTML（Trendee AI 原生审计 2026-11-19：
 *              /rfq 可抓正文仅 478 字符、全页无流程语义，属 P0「商业核心页对 AI 不可见」）。
 *              流程口径与 FlowStepper 的 pc_flow_s1~s7 逐字一致，两处改动须同步；
 *              并输出 HowTo 结构化数据（只描述页面已展示的事实，ADR-0023 边界内）。
 */
import type { Metadata } from "next";
import { absoluteUrl, pageSocialMetadata } from "@/lib/services/seo/site";
import { jsonLdScript } from "@/lib/services/seo/json-ld";
import { howToJsonLd } from "./process-section";
import PageClient from "./page-client";

const TITLE = "采购需求发布与询价（RFQ）";
const DESCRIPTION = "一键发布采购需求与询价单（RFQ），获取优质供应商报价与平台顾问支持";

export const metadata: Metadata = {
  // 只写页面名（网站名由根 layout 模板拼在首位）；“供应商快速响应”等卖点归入 description
  title: TITLE,
  description: DESCRIPTION,
  alternates: {
    canonical: absoluteUrl("/rfq"),
    languages: { "x-default": absoluteUrl("/rfq") },
  },
  ...pageSocialMetadata({ path: "/rfq", title: TITLE, description: DESCRIPTION }),
};

export default async function RFQPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const rawBoard = typeof sp.agentBoard === "string" ? sp.agentBoard.trim() : "";
  const rawId = typeof sp.id === "string" && /^\d+$/.test(sp.id) ? Number(sp.id) : undefined;
  return (
    <>
      <PageClient agentBoardId={rawBoard || undefined} editId={rawId} />
      {/* GEO：HowTo 结构化数据保留（机器可读、用户不可见）；七步流程的用户可见呈现
          由向导顶部 FlowStepper 承载，不再重复渲染文字版流程区（2026-11-27） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(howToJsonLd()) }} />
    </>
  );
}

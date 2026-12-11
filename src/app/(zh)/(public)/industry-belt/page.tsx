/**
 * /industry-belt — 产业带名录页（ISR 直出）
 */
import type { Metadata } from "next";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import { BROWSER_TITLE } from "@/lib/i18n/metadata";
import PageClient from "./page-client";
import { loadBeltMapInitial } from "./initial-data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // 只写页面名：网站名由根 layout 的 title.template 拼在首位
  title: "产业集群名录 · 国家级/省级集群供应商",
  description: "云境·国际采购平台产业集群名录：按国家级与省级产业集群浏览中国各地集群供应商，按地区与主导产业精准查找集群内认证企业。",
  openGraph: {
    title: BROWSER_TITLE.zh,
    description: "国家级/省级产业集群名录，按地区/主导产业浏览集群内供应商。",
    url: absoluteUrl("/industry-belt"),
    type: "website",
    images: [DEFAULT_OG_IMAGE],
  },
  alternates: {
    canonical: absoluteUrl("/industry-belt"),
    languages: { "x-default": absoluteUrl("/industry-belt") },
  },
};

export default async function IndustryBeltPage() {
  const initial = await loadBeltMapInitial();
  return <PageClient initial={initial} />;
}

/**
 * /supplier — ISR (revalidate: 3600)
 */
import type { Metadata } from "next";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import { BROWSER_TITLE } from "@/lib/i18n/metadata";
import PageClient from "./page-client";
import { loadSupplierInitial } from "./initial-data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // 只写页面名：网站名由根 layout 的 title.template 拼在首位
  title: "全球供应商名录查询 · 产业集群",
  description: "云境·国际采购平台供应商库：按行业、地区、资质筛选全球认证供应商，并可通过国家级/省级产业集群按地区查找集群内企业，助力精准匹配采购合作伙伴。",
  openGraph: {
    title: BROWSER_TITLE.zh,
    description: "全球认证供应商查询，按行业/产业集群/地区精准筛选。",
    url: absoluteUrl("/supplier"),
    type: "website",
    images: [DEFAULT_OG_IMAGE],
  },
  alternates: {
    canonical: absoluteUrl("/supplier"),
    languages: { "x-default": absoluteUrl("/supplier") },
  },
};

export default async function SupplierPage() {
  const initial = await loadSupplierInitial();
  return <PageClient initial={initial} />;
}

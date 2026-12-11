/**
 * /industry-belt/[id] — 产业带详情页（RSC 直出：带信息 + 首屏供应商）
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import PageClient from "./page-client";
import { loadBeltDetailInitial } from "./initial-data";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const beltId = Number(id);
  const belt = Number.isInteger(beltId) && beltId > 0 ? await loadBeltMetadata(beltId) : null;
  if (!belt) {
    return { title: "产业集群详情" };
  }
  return {
    // 只写页面名：网站名由根 layout 的 title.template 拼在首位
    title: `${belt.name} 供应商名录`,
    description: `${belt.name}（${[belt.province, belt.city].filter(Boolean).join(" · ")}）产业集群供应商名录：${belt.industrySummary ?? "主导产业企业"}，查看该产业集群内认证供应商并在线联系。`,
    openGraph: {
      title: `${belt.name} 供应商名录`,
      description: `${belt.name}产业集群内供应商，${belt.industrySummary ?? ""}`.trim(),
      url: absoluteUrl(`/industry-belt/${belt.id}`),
      type: "website",
      images: [DEFAULT_OG_IMAGE],
    },
    alternates: {
      canonical: absoluteUrl(`/industry-belt/${belt.id}`),
      languages: { "x-default": absoluteUrl(`/industry-belt/${belt.id}`) },
    },
  };
}

/** metadata 用轻量取数：只查带详情，不查供应商 */
async function loadBeltMetadata(beltId: number) {
  try {
    const { getIndustryBeltDetail } = await import("@/lib/services/industry-belt");
    return await getIndustryBeltDetail(beltId);
  } catch {
    return null;
  }
}

export default async function BeltPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const beltId = Number(id);
  if (!Number.isInteger(beltId) || beltId <= 0) notFound();
  const initial = await loadBeltDetailInitial(beltId);
  if (!initial) notFound();
  return <PageClient initial={initial} />;
}

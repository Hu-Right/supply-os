// i18n-allow-file: 公开国家代理招募页（中文主站）
/**
 * /partners/countries — 全球国家代理目录
 *
 * 主站只展示与导流：有 active 国家代理的显示代理，没有的显示空位并链接到合作伙伴门户的子站申请页。
 * 申请 / 审核都不在主站做。
 */
import type { Metadata } from "next";
import { listCountryAgentDirectory } from "@/lib/services/partner-agents";
import CountryAgentsDirectory from "./CountryAgentsDirectory";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "全球国家代理 · 招募中",
  description: "云境全球国家代理计划：每个国家 / 地区设一个国家代理，负责该国的招标信息发布。查看已入驻代理与正在招募的空位国家。",
};

export default async function CountryAgentsPage() {
  const { countries, summary } = await listCountryAgentDirectory();
  const portalBase = (process.env.PARTNER_PORTAL_URL || process.env.NEXT_PUBLIC_PARTNER_PORTAL_URL || "http://localhost:3100").replace(/\/$/, "");
  return <CountryAgentsDirectory countries={countries} summary={summary} portalBase={portalBase} />;
}

// i18n-allow-file: 公开国家代理名录页（中文主站）
/**
 * /partners/countries — 全球国家行业代理名录
 *
 * 主站只展示与导流：展示每个国家 / 地区各行业的代理入驻情况，空席位链到主站的申请页
 * （/partners/apply，复用合作伙伴门户的登录态）。审核在后台做，不在主站。
 */
import type { Metadata } from "next";
import { listCountryAgentDirectory } from "@/lib/services/partner-agents";
import CountryAgentsDirectory from "./CountryAgentsDirectory";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "全球国家代理",
  description:
    "按国家 / 地区查看云境国家行业代理入驻情况。席位按「国家 / 地区 × ISIC 行业小类」设置，每个席位一名代理；招募中的席位可提交申请。",
};

export default async function CountryAgentsPage() {
  const { countries, summary } = await listCountryAgentDirectory();
  return <CountryAgentsDirectory countries={countries} summary={summary} />;
}

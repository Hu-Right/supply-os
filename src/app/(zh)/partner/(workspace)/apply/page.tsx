import { redirect } from "next/navigation";
import { COUNTRIES } from "@/partner/lib/countries";

export const dynamic = "force-dynamic";

/**
 * 国家行业代理申请已搬到主站；子站保留登录 / 验证码 / 我的申请 / 发布工作区。
 * 旧入口（侧边栏、历史链接）统一回到主站申请页，并把国家带过去。
 */
export default async function ApplyRedirectPage({ searchParams }: { searchParams: Promise<{ country?: string | string[] }> }) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.country) ? sp.country[0] : sp.country;
  const code = raw ? raw.toUpperCase() : "";
  const countryCode = COUNTRIES.some((c) => c.code === code) ? code : "";
  const mainSite = (process.env.MAIN_SITE_URL || process.env.NEXT_PUBLIC_MAIN_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
  redirect(`${mainSite}/partners/apply${countryCode ? `?country=${countryCode}` : ""}`);
}

// i18n-allow-file: 主站 · 国家行业代理申请页（中文主站页面）
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { COUNTRY_CODES } from "@/shared/constants/countries";
import { getCurrentPartnerAccount } from "@/lib/services/partner-applications";
import ApplyForm from "./ApplyForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "申请国家行业代理",
  description: "选择国家 / 地区和 ISIC Rev.5 行业分类，申请成为云境国家行业代理。",
};

function portalBase(): string {
  return (process.env.PARTNER_PORTAL_URL || process.env.NEXT_PUBLIC_PARTNER_PORTAL_URL || "http://localhost:3100").replace(/\/$/, "");
}

function countryOptions(): { code: string; name: string }[] {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(["zh-CN"], { type: "region" });
  } catch {
    names = null;
  }
  return [...COUNTRY_CODES]
    .map((code) => ({ code, name: (() => { try { return names?.of(code) || code; } catch { return code; } })() }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

export default async function ApplyPage({ searchParams }: { searchParams: Promise<{ country?: string | string[] }> }) {
  const sp = await searchParams;
  const rawCountry = Array.isArray(sp.country) ? sp.country[0] : sp.country;
  const countryCode = rawCountry && (COUNTRY_CODES as readonly string[]).includes(rawCountry.toUpperCase()) ? rawCountry.toUpperCase() : "";

  const account = await getCurrentPartnerAccount();
  if (!account) {
    const h = await headers();
    const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
    const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
    const origin = (process.env.MAIN_SITE_URL || process.env.NEXT_PUBLIC_MAIN_SITE_URL || `${proto}://${host}`).replace(/\/$/, "");
    const next = `${origin}/partners/apply${countryCode ? `?country=${countryCode}` : ""}`;
    redirect(`${portalBase()}/login?next=${encodeURIComponent(next)}`);
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-6 lg:px-8">
      <div className="text-xs text-slate-500">
        <Link href="/partners/countries" className="hover:text-teal-700">国家代理名录</Link>
        <span className="mx-2">/</span>
        <span className="text-slate-700">申请国家行业代理</span>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-5 sm:px-6">
        <div>
          <div className="text-xs font-semibold text-teal-700">国家行业代理</div>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">申请国家行业代理</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            选择你想负责的国家 / 地区和行业。一个国家的一个行业只设一个代理，提交后由云境平台审核。
          </p>
        </div>
      </header>

      <ApplyForm
        account={{ name: account.name, org: account.org }}
        initialCountryCode={countryCode}
        portalBase={portalBase()}
        countryOptions={countryOptions()}
      />
    </div>
  );
}

"use client";

// i18n-allow-file: 公开国家代理目录（中文主站页面）
/**
 * 全球国家行业代理名录
 *
 * 轻量目录式布局：页头 + 概览数字 + 世界地图 / 国家面板。
 * 地图负责看全局，右侧面板负责搜索、按大洲浏览和查看单个国家的行业代理席位。
 */
import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Check, Clock3, Globe2, Layers, ShieldCheck } from "lucide-react";
import type { CountryAgentCard, CountryAgentStatus, CountryAgentSummary } from "@/lib/services/partner-agents";
import AgentMapCanvas from "./AgentMapCanvas";
import CountryAgentPanel from "./CountryAgentPanel";
import { REGION_ORDER, regionOf, type RegionKey } from "./regions";

const STEPS = [
  { title: "选择席位", desc: "选定国家 / 地区与 ISIC 行业小类，一个席位只设一名代理。" },
  { title: "提交申请", desc: "登录合作伙伴账号后提交，等待云境平台审核。" },
  { title: "审核开通", desc: "审核通过后获得该行业板块的招标信息发布权限。" },
];

const RULES = [
  "席位单位：国家 / 地区 + ISIC Rev.5 行业小类（4 位）。",
  "一个席位只设一名代理；已有在审申请或已入驻代理时，其他人不可重复申请。",
  "代理负责该国家 / 地区对应行业的招标信息发布。",
  "申请被退回后，可在原申请上修改并重新提交。",
];

const OVERVIEW: { key: string; label: string; hint: string; icon: typeof Globe2; tone: string; value: (s: CountryAgentSummary) => number }[] = [
  { key: "active", label: "已入驻国家", hint: "已有行业代理", icon: BadgeCheck, tone: "bg-teal-50 text-teal-700", value: (s) => s.active },
  { key: "pending", label: "审核中", hint: "代理申请待审核", icon: Clock3, tone: "bg-amber-50 text-amber-700", value: (s) => s.pending },
  { key: "open", label: "招募中", hint: "暂时没有代理", icon: Layers, tone: "bg-sky-50 text-sky-700", value: (s) => s.open },
  { key: "total", label: "国家 / 地区", hint: "覆盖全球", icon: Globe2, tone: "bg-slate-100 text-slate-600", value: (s) => s.total },
];

export default function CountryAgentsDirectory({
  countries,
  summary,
}: {
  countries: CountryAgentCard[];
  summary: CountryAgentSummary;
}) {
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<CountryAgentStatus | null>(null);
  const panelRef = useRef<HTMLElement>(null);

  const [region, setRegion] = useState<RegionKey>(() => {
    const happening = REGION_ORDER.find((key) =>
      countries.some((c) => regionOf(c.code) === key && (c.status === "active" || c.status === "pending"))
    );
    return happening ?? "asia";
  });

  const byCode = useMemo(() => new Map(countries.map((c) => [c.code, c])), [countries]);
  const selected = selectedCode ? byCode.get(selectedCode) ?? null : null;
  const counts = useMemo(() => {
    const out: Record<CountryAgentStatus, number> = { active: 0, pending: 0, open: 0, unavailable: 0 };
    for (const c of countries) out[c.status] += 1;
    return out;
  }, [countries]);

  const select = useCallback((code: string) => {
    setSelectedCode(code);
    setQuery("");
    if (window.matchMedia("(max-width: 1023px)").matches) {
      window.requestAnimationFrame(() => {
        const el = panelRef.current;
        if (!el) return;
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 12, behavior: "smooth" });
      });
    }
  }, []);

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:space-y-5 sm:px-6 lg:px-8">
      <header className="rounded-2xl border border-slate-200 bg-white px-5 py-5 sm:px-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-teal-700">
              <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
              全球国家行业代理
            </div>
            <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900 sm:text-[32px]">
              国家行业代理名录
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              按国家 / 地区查看各行业代理的入驻情况，找到可以申请的国家行业席位。
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="#rules"
              className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
            >
              申请规则
            </Link>
            <Link
              href="/partners/apply"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800"
            >
              申请国家行业代理
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white px-5 py-4 sm:px-6">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
          {OVERVIEW.map((item, index) => {
            const Icon = item.icon;
            return (
              <div
                key={item.key}
                className={`flex items-center gap-3 ${index > 0 ? "sm:border-l sm:border-slate-100 sm:pl-5" : ""}`}
              >
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${item.tone}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <dt className="text-xs text-slate-500">{item.label}</dt>
                  <dd className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="text-2xl font-black leading-none tracking-tight text-slate-900 tabular-nums">
                      {item.value(summary)}
                    </span>
                    <span className="text-[11px] text-slate-400">{item.hint}</span>
                  </dd>
                </div>
              </div>
            );
          })}
        </dl>
      </section>

      <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_350px] lg:gap-5">
        <div className="self-start overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-end justify-between gap-2 px-5 pb-1 pt-5 sm:px-6">
            <div>
              <h2 className="text-base font-bold text-slate-900">全球代理分布</h2>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                点击地图上的国家，或在右侧搜索、按大洲选择。颜色代表该国家当前代理状态。
              </p>
            </div>
            <span className="text-[11px] text-slate-400">数据更新至今日</span>
          </div>
          <div className="p-3 pt-4 sm:p-5 sm:pt-4">
            <AgentMapCanvas
              className="h-[300px] rounded-xl bg-[#f7fbfa] sm:h-[390px] lg:h-[510px]"
              countries={countries}
              counts={counts}
              selectedCode={selectedCode}
              focus={focus}
              onSelect={select}
              onFocusChange={setFocus}
            />
          </div>
        </div>

        <aside ref={panelRef} className="scroll-mt-4 self-start lg:sticky lg:top-4">
          <CountryAgentPanel
            countries={countries}
            selected={selected}
            query={query}
            onQueryChange={setQuery}
            region={region}
            onRegionChange={setRegion}
            onSelect={select}
            onClose={() => setSelectedCode(null)}
          />
        </aside>
      </section>

      <section id="rules" className="scroll-mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-12">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <span className="h-4 w-1 rounded-full bg-teal-600" aria-hidden="true" />
              如何成为国家行业代理
            </h2>
            <ol className="mt-4 grid gap-3 sm:grid-cols-3">
              {STEPS.map((step, index) => (
                <li key={step.title} className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-white text-xs font-black text-teal-700 ring-1 ring-teal-200">
                    {index + 1}
                  </span>
                  <h3 className="mt-3 text-sm font-bold text-slate-900">{step.title}</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-500">{step.desc}</p>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
              席位规则
            </h2>
            <ul className="mt-4 space-y-2.5">
              {RULES.map((rule) => (
                <li key={rule} className="flex gap-2.5 text-sm leading-6 text-slate-600">
                  <Check className="mt-1 h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-100 pt-5 text-sm text-slate-500">
          <span>需要查找采购公告？</span>
          <Link href="/procurement" className="font-semibold text-teal-700 hover:underline">浏览全球商机</Link>
          <span className="mx-1 text-slate-300" aria-hidden="true">·</span>
          <span>想成为供应商？</span>
          <Link href="/supplier" className="font-semibold text-teal-700 hover:underline">进入供应商库</Link>
        </div>
      </section>
    </div>
  );
}

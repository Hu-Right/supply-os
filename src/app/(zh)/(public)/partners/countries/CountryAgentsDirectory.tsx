"use client";

// i18n-allow-file: 公开国家代理目录（中文主站页面）
import { useMemo, useState } from "react";
import Link from "next/link";
import type { CountryAgentCard, CountryAgentSummary } from "@/lib/services/partner-agents";

type Filter = "all" | "active" | "open" | "pending";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "全部国家" },
  { key: "active", label: "已入驻" },
  { key: "open", label: "虚位以待" },
  { key: "pending", label: "审核中" },
];

const STATUS_BADGE: Record<CountryAgentCard["status"], { label: string; cls: string }> = {
  active: { label: "已入驻", cls: "bg-teal-50 text-teal-700 ring-teal-200" },
  open: { label: "虚位以待", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  pending: { label: "审核中", cls: "bg-blue-50 text-blue-700 ring-blue-200" },
  unavailable: { label: "暂未开放", cls: "bg-slate-100 text-slate-500 ring-slate-200" },
};

export default function CountryAgentsDirectory({
  countries,
  summary,
  portalBase,
}: {
  countries: CountryAgentCard[];
  summary: CountryAgentSummary;
  portalBase: string;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return countries.filter((c) => {
      if (filter === "active" && c.status !== "active") return false;
      if (filter === "open" && c.status !== "open") return false;
      if (filter === "pending" && c.status !== "pending") return false;
      if (!needle) return true;
      return c.name.toLowerCase().includes(needle) || c.code.toLowerCase().includes(needle) || (c.agentOrg || "").toLowerCase().includes(needle);
    });
  }, [countries, filter, q]);

  const counts: Record<Filter, number> = {
    all: summary.total,
    active: summary.active,
    open: summary.open,
    pending: summary.pending,
  };

  return (
    <div className="bg-[#F6F8FA] pb-16">
      <section className="bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950 px-4 pb-14 pt-12 text-white sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <div className="text-xs font-semibold tracking-[0.18em] text-teal-300">全球国家代理 · 招募中</div>
          <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-5xl">每个国家，都有一个负责招标信息的人。</h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-300 sm:text-base">
            云境全球国家代理计划：每个国家 / 地区设一个国家代理席位，由代理方负责该国家的招标信息发布与维护。
            还没有代理的国家，就是等待认领的空位。
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#country-directory" className="rounded-full bg-teal-500 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-teal-400">
              查看空位国家
            </a>
            <Link href="/procurement" className="rounded-full border border-white/25 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10">
              浏览全球采购公告
            </Link>
          </div>
        </div>
      </section>

      <div className="mx-auto -mt-8 max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-semibold text-slate-500">覆盖国家 / 地区</div>
            <div className="mt-2 text-3xl font-black text-slate-900">{summary.total}</div>
          </div>
          <div className="rounded-2xl border border-teal-200 bg-teal-50 p-4 shadow-sm">
            <div className="text-xs font-semibold text-teal-700">已入驻代理</div>
            <div className="mt-2 text-3xl font-black text-teal-800">{summary.active}</div>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
            <div className="text-xs font-semibold text-amber-700">虚位以待</div>
            <div className="mt-2 text-3xl font-black text-amber-800">{summary.open}</div>
          </div>
          <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 shadow-sm">
            <div className="text-xs font-semibold text-blue-700">审核中</div>
            <div className="mt-2 text-3xl font-black text-blue-800">{summary.pending}</div>
          </div>
        </div>

        <div id="country-directory" className="mt-8 scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-2">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                    filter === f.key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {f.label} <span className="ml-1 opacity-70">{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <label className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 lg:w-72">
              <span aria-hidden className="text-slate-400">⌕</span>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索国家 / 地区名或代码"
                className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
                aria-label="搜索国家或地区"
              />
            </label>
          </div>

          {list.length === 0 ? (
            <div className="mt-10 rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center text-sm text-slate-500">
              没有找到匹配的国家或地区，换个关键词试试。
            </div>
          ) : (
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((c) => {
                const badge = STATUS_BADGE[c.status];
                return (
                  <article key={c.code} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-teal-300 hover:shadow-md">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-xs font-black tracking-wider text-white">
                          {c.code}
                        </span>
                        <div className="min-w-0">
                          <h3 className="truncate text-[15px] font-bold text-slate-900">{c.name}</h3>
                          <div className="mt-0.5 text-[11px] text-slate-400">{c.code}</div>
                        </div>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-bold ring-1 ring-inset ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>

                    <div className="mt-4 flex-1 text-[13px] leading-6">
                      {c.status === "active" ? (
                        <>
                          <div className="font-semibold text-slate-800">{c.agentOrg || c.agentName || "已入驻国家代理"}</div>
                          <div className="mt-1 text-xs text-slate-500">
                            已发布采购需求 <span className="font-bold text-slate-700">{c.demandCount}</span> 条
                            {c.since ? ` · 入驻于 ${c.since}` : ""}
                          </div>
                        </>
                      ) : c.status === "open" ? (
                        <>
                          <p className="text-slate-600">这个国家的代理席位还空着。</p>
                          <p className="mt-0.5 text-xs text-slate-400">负责该国的招标信息发布，先到先得。</p>
                        </>
                      ) : c.status === "pending" ? (
                        <p className="text-slate-600">该国家的代理申请正在审核中，暂不接受新的申请。</p>
                      ) : (
                        <p className="text-slate-500">该国家代理席位暂未开放申请。</p>
                      )}
                    </div>

                    {c.status === "open" ? (
                      <a
                        href={`${portalBase}/apply?country=${c.code}`}
                        className="mt-4 inline-flex items-center justify-center rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-teal-800"
                      >
                        申请成为该国代理 →
                      </a>
                    ) : c.status === "active" ? (
                      <Link
                        href={`/partners/countries/${c.code}`}
                        className="mt-4 inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-teal-300 hover:text-teal-700"
                      >
                        查看国家板块 →
                      </Link>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 text-xs leading-6 text-slate-500">
          <h2 className="text-sm font-bold text-slate-900">国家代理做什么？</h2>
          <p className="mt-2">
            国家代理负责该国家 / 地区的招标信息发布，拥有该国家板块的「内容发布」权限。申请在合作伙伴门户提交，经云境平台审核通过后生效。
          </p>
          <p className="mt-1">
            已经是合作伙伴？<Link href="/procurement" className="font-semibold text-teal-700 hover:underline">浏览全球采购公告</Link>
            <span className="mx-2">·</span>
            想先了解云境？<Link href="/about" className="font-semibold text-teal-700 hover:underline">关于我们</Link>
          </p>
        </div>
      </div>
    </div>
  );
}

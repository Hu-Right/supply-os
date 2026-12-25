"use client";

// i18n-allow-file: 公开国家代理目录（中文主站页面）
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { CountryAgentCard, CountryAgentSummary } from "@/lib/services/partner-agents";

type Filter = "all" | "active" | "open" | "pending";

const PAGE_SIZE = 18;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "active", label: "已入驻" },
  { key: "open", label: "招募中" },
  { key: "pending", label: "审核中" },
];

const STATUS_BADGE: Record<CountryAgentCard["status"], { label: string; cls: string }> = {
  active: { label: "已入驻", cls: "bg-teal-50 text-teal-700 ring-teal-200" },
  open: { label: "招募中", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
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
  const [page, setPage] = useState(1);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return countries.filter((c) => {
      if (filter === "active" && c.status !== "active") return false;
      if (filter === "open" && c.status !== "open") return false;
      if (filter === "pending" && c.status !== "pending") return false;
      if (!needle) return true;
      return (
        c.name.toLowerCase().includes(needle) ||
        c.code.toLowerCase().includes(needle) ||
        (c.agentOrg || "").toLowerCase().includes(needle)
      );
    });
  }, [countries, filter, q]);

  const counts: Record<Filter, number> = {
    all: summary.total,
    active: summary.active,
    open: summary.open,
    pending: summary.pending,
  };
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = list.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [filter, q]);

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-5 sm:px-6 lg:px-8">
      <header className="rounded-2xl border border-slate-200 bg-white px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-teal-700">全球国家代理</div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">国家代理名录</h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              按国家 / 地区查看国家代理入驻情况。国家代理负责该国家 / 地区的招标信息发布。
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="inline-block h-2 w-2 rounded-full bg-teal-500" />
            按国家 / 地区设置代理
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-2xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-slate-900">{summary.total}</span>
          <span className="text-xs text-slate-500">国家 / 地区</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-teal-700">{summary.active}</span>
          <span className="text-xs text-slate-500">已入驻代理</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-amber-600">{summary.open}</span>
          <span className="text-xs text-slate-500">招募中</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black text-blue-700">{summary.pending}</span>
          <span className="text-xs text-slate-500">审核中</span>
        </div>
      </div>

      <section id="country-directory" className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  filter === f.key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {f.label} <span className="ml-0.5 opacity-60">{counts[f.key]}</span>
              </button>
            ))}
          </div>
          <label className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 sm:w-64">
            <span aria-hidden className="text-slate-400">⌕</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索国家 / 地区"
              className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
              aria-label="搜索国家或地区"
            />
          </label>
        </div>

        {list.length === 0 ? (
          <div className="px-6 py-14 text-center text-sm text-slate-500">
            没有找到匹配的国家或地区，换个关键词试试。
          </div>
        ) : (
          <div className="grid gap-x-6 gap-y-0 px-2 sm:grid-cols-2 sm:px-3 lg:grid-cols-3">
            {paged.map((c) => {
              const badge = STATUS_BADGE[c.status];
              return (
                <article key={c.code} className="flex flex-col border-b border-slate-100 px-2 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-9 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[11px] font-bold text-slate-600">
                        {c.code}
                      </span>
                      <h3 className="truncate text-[15px] font-bold text-slate-900">{c.name}</h3>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-1 items-center justify-between gap-3 text-xs">
                    {c.status === "active" ? (
                      <>
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-700">{c.agentOrg || c.agentName || "国家代理"}</div>
                          <div className="mt-0.5 text-slate-400">已发布采购需求 {c.demandCount} 条</div>
                        </div>
                        <Link href={`/partners/countries/${c.code}`} className="shrink-0 font-semibold text-teal-700 hover:underline">
                          查看 →
                        </Link>
                      </>
                    ) : c.status === "open" ? (
                      <>
                        <span className="text-slate-500">暂无国家代理</span>
                        <a href={`${portalBase}/apply?country=${c.code}`} className="shrink-0 font-semibold text-teal-700 hover:underline">
                          申请国家代理 →
                        </a>
                      </>
                    ) : c.status === "pending" ? (
                      <span className="text-slate-500">代理申请审核中</span>
                    ) : (
                      <span className="text-slate-400">暂未开放申请</span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:px-5">
          <span>共 {list.length} 个国家 / 地区 · 第 {safePage} / {totalPages} 页</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-600 transition hover:border-teal-300 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              上一页
            </button>
            <span className="min-w-16 text-center tabular-nums">{safePage} / {totalPages}</span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-600 transition hover:border-teal-300 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              下一页
            </button>
          </div>
        </div>
      </section>

      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 text-xs leading-6 text-slate-500">
        <h2 className="text-sm font-bold text-slate-900">关于国家代理</h2>
        <p className="mt-1">
          国家代理负责该国家 / 地区的招标信息发布，拥有该国家板块的内容发布权限。申请在合作伙伴门户提交，经云境平台审核通过后生效。
        </p>
        <p className="mt-0.5">
          需要查找采购公告？<Link href="/procurement" className="font-semibold text-teal-700 hover:underline">浏览全球商机</Link>
          <span className="mx-2">·</span>
          想成为供应商？<Link href="/supplier" className="font-semibold text-teal-700 hover:underline">进入供应商库</Link>
        </p>
      </div>
    </div>
  );
}

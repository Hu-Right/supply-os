"use client";

// i18n-allow-file: 公开国家代理名录的右侧面板（中文主站页面）
/**
 * 国家 / 地区面板
 *
 * 未选国家：搜索 + 大洲切换 + 国家列表（列表两列排列，方便快速点选）；
 * 选中后切换成国家详情，展示状态、各行业代理和申请入口。
 * 搜索在任何状态下都可用。
 */
import Link from "next/link";
import { ArrowLeft, ArrowRight, Search, SearchX, X } from "lucide-react";
import { CountryFlag } from "@/shared/ui";
import { cn } from "@/shared/utils";
import type { CountryAgentCard } from "@/lib/services/partner-agents";
import { STATUS_META } from "./agentStatus";
import { REGION_ORDER, regionOf, type RegionKey } from "./regions";

export interface CountryAgentPanelProps {
  countries: CountryAgentCard[];
  selected: CountryAgentCard | null;
  query: string;
  onQueryChange: (value: string) => void;
  region: RegionKey;
  onRegionChange: (region: RegionKey) => void;
  onSelect: (code: string) => void;
  onClose: () => void;
}

const REGION_LABELS: Record<RegionKey, string> = {
  asia: "亚洲",
  europe: "欧洲",
  africa: "非洲",
  "north-america": "北美洲",
  "south-america": "南美洲",
  oceania: "大洋洲",
  other: "其他",
};

export default function CountryAgentPanel({
  countries,
  selected,
  query,
  onQueryChange,
  region,
  onRegionChange,
  onSelect,
  onClose,
}: CountryAgentPanelProps) {
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const matches = searching
    ? countries.filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
    : [];
  const regionCounts = REGION_ORDER.reduce(
    (acc, key) => {
      acc[key] = 0;
      return acc;
    },
    {} as Record<RegionKey, number>
  );
  for (const c of countries) regionCounts[regionOf(c.code)] += 1;

  const listed = searching ? matches : countries.filter((c) => regionOf(c.code) === region);
  const showDetail = Boolean(selected) && !searching;

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-4 pb-4 pt-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">{showDetail ? "国家详情" : "国家 / 地区"}</h2>
          {!showDetail ? <span className="text-[11px] text-slate-400">共 {countries.length} 个</span> : null}
        </div>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="text"
            enterKeyHint="search"
            autoCapitalize="none"
            autoComplete="off"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onQueryChange("");
              if (e.key === "Enter" && matches[0]) onSelect(matches[0].code);
            }}
            placeholder="搜索国家 / 地区名称或代码"
            aria-label="搜索国家或地区"
            className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-9 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-500/15"
          />
          {query ? (
            <button
              type="button"
              onClick={() => onQueryChange("")}
              aria-label="清除搜索"
              className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {showDetail && selected ? (
        <div className="p-4 sm:p-5">
          <CountryDetail card={selected} onClose={onClose} />
        </div>
      ) : (
        <div className="p-4">
          {searching ? (
            <p className="mb-3 text-xs text-slate-500">
              {matches.length ? `找到 ${matches.length} 个国家 / 地区` : "没有匹配的结果"}
            </p>
          ) : (
            <div role="tablist" aria-label="按大洲浏览" className="flex flex-wrap gap-1">
              {REGION_ORDER.map((key) => {
                const active = key === region;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onRegionChange(key)}
                    className={cn(
                      "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                      active ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    )}
                  >
                    {REGION_LABELS[key]}
                    <span className={cn("ml-1 tabular-nums", active ? "text-teal-200" : "text-slate-400")}>
                      {regionCounts[key]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {listed.length === 0 ? (
            <div className="mt-3 flex flex-col items-center rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center">
              <SearchX className="h-6 w-6 text-slate-300" aria-hidden="true" />
              <p className="mt-2 text-sm text-slate-600">换个名称或代码试试</p>
              <p className="mt-1 text-xs text-slate-400">支持中文名称与 ISO 两位代码，例如「俄罗斯」或「RU」。</p>
            </div>
          ) : (
            <ul className="mt-3 grid max-h-[366px] grid-cols-2 gap-x-1 gap-y-0.5 overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-200 [&::-webkit-scrollbar-track]:bg-transparent">
              {listed.map((c) => (
                <li key={c.code}>
                  <CountryRow card={c} onSelect={onSelect} />
                </li>
              ))}
            </ul>
          )}
          {!searching ? <p className="mt-3 text-[11px] text-slate-400">地图上较小的国家 / 地区可从这里选择。</p> : null}
        </div>
      )}
    </div>
  );
}

function CountryRow({ card, onSelect }: { card: CountryAgentCard; onSelect: (code: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(card.code)}
      title={`${card.name} · ${STATUS_META[card.status].label}`}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 transition-colors hover:bg-teal-50 hover:text-teal-900"
    >
      <CountryFlag name={card.code} className="h-3.5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{card.name}</span>
      {card.status !== "open" ? (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STATUS_META[card.status].dot }} aria-hidden="true" />
      ) : null}
    </button>
  );
}

function CountryDetail({ card, onClose }: { card: CountryAgentCard; onClose: () => void }) {
  const meta = STATUS_META[card.status];
  const region = REGION_LABELS[regionOf(card.code)];

  let summary: string;
  if (card.status === "active") {
    summary = `该国家已有 ${card.activeCount} 个行业的国家行业代理${
      card.pendingCount ? `，另有 ${card.pendingCount} 个行业申请审核中` : ""
    }${card.demandCount ? `，累计发布需求 ${card.demandCount} 条` : ""}。`;
  } else if (card.status === "pending") {
    summary = `有 ${card.pendingCount} 个行业的代理申请正在审核中，暂未入驻。`;
  } else if (card.status === "unavailable") {
    summary = "该国当前的行业代理席位暂未开放申请。";
  } else {
    summary = "该国暂无国家行业代理，全部行业席位均可申请。";
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 transition-colors hover:text-teal-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          返回列表
        </button>
        <span className="text-[11px] text-slate-400">{region} · {card.code}</span>
      </div>

      <div className="mt-4 flex items-start gap-3">
        <span className="shrink-0 overflow-hidden rounded-md ring-1 ring-slate-900/10">
          <CountryFlag name={card.code} className="h-9 w-[54px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-black leading-tight text-slate-900">{card.name}</h2>
          <span className={cn("mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ring-inset", meta.badge)}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.dot }} aria-hidden="true" />
            {meta.label}
          </span>
        </div>
      </div>

      <p className="mt-4 text-sm leading-6 text-slate-600">{summary}</p>

      {card.status === "open" ? (
        <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2.5 text-xs leading-5 text-slate-500">
          席位按「国家 / 地区 × ISIC 行业大类」设置，申请时选择到行业大类（2 位）即可。
        </p>
      ) : null}

      {card.industries.length > 0 ? (
        <>
          <h3 className="mt-4 text-xs font-semibold text-slate-500">负责行业 / 申请行业</h3>
          <ul className="mt-2 space-y-2">
            {card.industries.slice(0, 8).map((i) => (
              <li key={i.boardId} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-slate-800">{i.nameZh}</span>
                  <span className="shrink-0 text-[11px] text-slate-400">ISIC {i.code}</span>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {i.status === "active"
                    ? `${i.agentOrg || i.agentName || "已入驻"} · 已发布需求 ${i.demandCount} 条`
                    : i.status === "pending"
                      ? "代理申请审核中"
                      : "暂不可申请"}
                </div>
              </li>
            ))}
          </ul>
          {card.industries.length > 8 ? (
            <p className="mt-2 text-xs text-slate-400">另有 {card.industries.length - 8} 个行业，进入国家板块查看。</p>
          ) : null}
        </>
      ) : null}

      <div className="mt-5 space-y-2">
        <Link
          href={`/partners/apply?country=${card.code}`}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-teal-800"
        >
          申请该国行业代理
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        {card.status === "active" ? (
          <Link
            href={`/partners/countries/${card.code}`}
            className="inline-flex w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            查看国家板块
          </Link>
        ) : null}
      </div>
    </>
  );
}

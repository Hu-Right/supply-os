/**
 * 产业集群页 — 全国地图逐级下钻（2026-12-11 定稿形态）
 * Belt Map Directory
 *
 * @module features/industry-belt/pages/BeltMapDirectory
 * @description 供应商库第二检索轴的集群视图：左侧中国地图（省级行政区着色 = 集群数量），
 *              右侧下钻面板（全国排行 → 省内集群列表）；点击集群进入集群详情页（该集群供应商）。
 *              首屏数据由 RSC 直出（initial.clusters，全部启用带），省份聚合在前端完成；
 *              兵团数据并入新疆显示；跨省集群暂未上图（面板黄色提示）。
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Building2, MapPin } from "lucide-react";
import { useLocale } from "@/core/i18n";
import { Button, EmptyState } from "@/shared/ui";
import { aggregateBeltsByProvince, beltsOfProvince } from "../../aggregate";
import type { IndustryBeltItem } from "../../api";
import { ChinaClusterMap } from "../../components/ChinaClusterMap";

export interface BeltMapInitial {
  clusters: IndustryBeltItem[];
}

function levelBadgeClass(level: "national" | "province"): string {
  return level === "national"
    ? "bg-teal-50 text-teal-700"
    : "bg-sky-50 text-sky-700";
}

export default function BeltMapDirectory({ initial }: { initial?: BeltMapInitial } = {}) {
  const { t } = useLocale();
  const clusters = useMemo(() => initial?.clusters ?? [], [initial]);

  const [selectedProvince, setSelectedProvince] = useState<string | null>(null);

  /** 省份聚合（集群数 / 国家级数），兵团并入新疆、跨省不入图（共享口径 aggregate.ts） */
  const { countsByProvince, nationalByProvince, ranking, crossCount } = useMemo(
    () => aggregateBeltsByProvince(clusters),
    [clusters],
  );

  /** 省层集群列表：国家级在前、同级按名称（共享口径） */
  const provinceClusters = useMemo(
    () => (selectedProvince ? beltsOfProvince(clusters, selectedProvince) : []),
    [clusters, selectedProvince],
  );

  const cityChips = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of provinceClusters) if (c.city) counts[c.city] = (counts[c.city] ?? 0) + 1;
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [provinceClusters]);

  const nationalInProvince = provinceClusters.filter((c) => c.level === "national").length;
  const coveredProvinces = ranking.length;

  return (
    <div className="space-y-4">
      {/* 回供应商库 */}
      <Link
        href="/supplier"
        className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-teal-600 transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        {t("navSupplierLibrary")}
      </Link>

      {/* 面包屑：全国 / 省份 */}
      <div className="flex items-center gap-1.5 text-xs text-slate-500 flex-wrap" aria-live="polite">
        <button
          type="button"
          onClick={() => setSelectedProvince(null)}
          className={`px-2 py-0.5 rounded-full text-xs font-bold border transition-colors ${
            selectedProvince === null
              ? "bg-teal-600 text-white border-teal-600"
              : "bg-white text-slate-600 border-slate-200 hover:border-teal-300"
          }`}
        >
          {t("beltMapCountry")}
        </button>
        {selectedProvince && (
          <>
            <span className="text-slate-300">/</span>
            <b className="text-slate-800 px-1">{selectedProvince}</b>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-4">
        {/* ═══ 左：中国地图 ═══ */}
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="text-sm font-extrabold text-slate-900 px-4 pt-3">{t("beltMapTitle")}</div>
          <div className="text-2xs text-slate-400 px-4 pt-0.5">{t("beltMapHint")}</div>
          <div className="px-2 pt-1">
            <ChinaClusterMap
              countsByProvince={countsByProvince}
              selected={selectedProvince}
              onSelectProvince={(name) => setSelectedProvince(name)}
            />
          </div>
          <div className="flex items-center gap-1.5 px-4 pb-3 text-2xs text-slate-400 flex-wrap">
            <span className="w-3.5 h-2.5 rounded-sm bg-slate-100 inline-block" /> 0
            <span className="w-3.5 h-2.5 rounded-sm bg-teal-100 inline-block" /> 1–10
            <span className="w-3.5 h-2.5 rounded-sm bg-teal-200 inline-block" /> 11–20
            <span className="w-3.5 h-2.5 rounded-sm bg-teal-300 inline-block" /> 21–30
            <span className="w-3.5 h-2.5 rounded-sm bg-teal-400 inline-block" /> 31–40
            <span className="w-3.5 h-2.5 rounded-sm bg-teal-600 inline-block" /> 41+
          </div>
        </div>

        {/* ═══ 右：下钻面板 ═══ */}
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col">
          {!selectedProvince ? (
            <>
              <div className="px-4 pt-3.5 pb-2.5 border-b border-slate-100">
                <div className="text-sm font-extrabold text-slate-900">{t("beltMapOverview")}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {t("beltMapTotalCount", { n: clusters.length })} · {t("beltMapProvinces", { n: coveredProvinces })}
                </div>
              </div>
              {crossCount > 0 && (
                <div className="mx-4 mt-3 rounded-lg bg-amber-50 px-3 py-2 text-2xs text-amber-700">
                  {t("beltMapCrossNote", { n: crossCount })}
                </div>
              )}
              <div className="overflow-y-auto max-h-[520px]">
                {ranking.map(([prov, n], i) => (
                  <button
                    key={prov}
                    type="button"
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 border-b border-slate-50 text-xs hover:bg-slate-50 transition-colors"
                    onClick={() => setSelectedProvince(prov)}
                  >
                    <span className="w-6 text-slate-400 font-extrabold text-2xs">{i + 1}</span>
                    <span className="flex-1 text-left font-bold text-slate-700 truncate">{prov}</span>
                  <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 font-bold text-2xs">
                    {t("beltLevelNational")} {nationalByProvince[prov] ?? 0}
                  </span>
                    <span className="font-extrabold text-teal-600">{n}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-300" />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="px-4 pt-3.5 pb-2.5 border-b border-slate-100">
                <div className="text-sm font-extrabold text-slate-900">{selectedProvince}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {t("beltMapTotalCount", { n: provinceClusters.length })} · {t("beltLevelNational")}{" "}
                  {nationalInProvince} · {t("beltMapClickCluster")}
                </div>
              </div>
              {cityChips.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5 border-b border-slate-50">
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-2xs font-bold text-slate-500">
                    {t("beltCityDist")}
                  </span>
                  {cityChips.map(([city, n]) => (
                    <span key={city} className="px-2 py-0.5 rounded-full bg-slate-50 text-2xs font-bold text-slate-600">
                      {city} <b className="text-teal-600">{n}</b>
                    </span>
                  ))}
                </div>
              )}
              <div className="overflow-y-auto max-h-[520px]">
                {provinceClusters.length === 0 ? (
                  <EmptyState title={t("beltSuppliersEmptyTitle")} description={t("beltSuppliersEmptyDesc")} />
                ) : (
                  provinceClusters.map((c) => (
                      <Link
                        key={c.id}
                        href={`/industry-belt/${c.id}`}
                        className="flex items-center gap-2.5 px-4 py-2.5 border-b border-slate-50 text-xs hover:bg-slate-50 transition-colors"
                      >
                        <span className="flex-1 min-w-0 font-bold text-slate-700 truncate">{c.name}</span>
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded text-2xs font-bold ${levelBadgeClass(c.level)}`}
                        >
                          {c.level === "national" ? t("beltLevelNational") : t("beltLevelProvince")}
                        </span>
                        <span className="shrink-0 text-2xs text-slate-400 flex items-center gap-0.5">
                          <MapPin className="w-3 h-3" />
                          {c.city || selectedProvince}
                        </span>
                        <span className="shrink-0 font-extrabold text-teal-600 flex items-center gap-0.5">
                          <Building2 className="w-3.5 h-3.5" />
                          {t("beltCardSuppliers", { n: c.supplierCount })}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      </Link>
                    ))
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* 空态兜底（名录为空时整页退化） */}
      {clusters.length === 0 && (
        <div className="py-6">
          <EmptyState
            title={t("beltEmptyTitle")}
            description={t("beltEmptyDesc")}
            action={
              <Button variant="outline" onClick={() => setSelectedProvince(null)}>
                {t("supplierResetBtn")}
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}

BeltMapDirectory.displayName = "BeltMapDirectory";

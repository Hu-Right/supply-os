/**
 * 供应商库的产业集群地图下钻（2026-12-11 定稿形态 · 供应商页版）
 * Supplier Belt Map Drill
 *
 * @module features/supplier/pages/SupplierPage/BeltMapDrill
 * @description 供应商库的集群主轴以地图下钻呈现（与产业集群名录页同款交互）：
 *              左侧中国地图（省级行政区着色 = 集群数量），右侧下钻面板
 *              （全国排行 → 省内集群列表）。与名录页的区别：点集群不跳详情页，
 *              而是就地筛选下方供应商列表（belt_id 轴，再点取消）。
 *              首屏集群由 RSC 直出瘦身条目（BeltMapPoint）；省份聚合与
 *              兵团并入新疆、跨省只计数的口径走 aggregate.ts 共享工具。
 */
import { useMemo, useState } from "react";
import { ArrowRight, Building2, Check, MapPin } from "lucide-react";
import { aggregateBeltsByCity, aggregateBeltsByProvince, beltsOfProvince } from "@/features/industry-belt/aggregate";
import { ChinaClusterMap } from "@/features/industry-belt/components/ChinaClusterMap";
import type { BeltMapPoint } from "@/features/industry-belt/api";

interface BeltMapDrillProps {
  /** 全部启用带（RSC 直出瘦身条目） */
  belts: BeltMapPoint[];
  /** 当前集群筛选（null = 全部供应商），面板选中态与之受控同步 */
  beltId: number | null;
  onSelectBelt: (id: number | null) => void;
  /** i18n 翻译函数 */
  t: (key: string, params?: Record<string, string | number>) => string;
}

function levelBadgeClass(level: "national" | "province"): string {
  return level === "national"
    ? "bg-teal-50 text-teal-700"
    : "bg-sky-50 text-sky-700";
}

export function BeltMapDrill({ belts, beltId, onSelectBelt, t }: BeltMapDrillProps) {
  const [selectedProvince, setSelectedProvince] = useState<string | null>(null);
  /** 省内城市下钻：null = 省视图（全部城市），非空 = 只看该市 */
  const [selectedCity, setSelectedCity] = useState<string | null>(null);

  /** 省份聚合（集群数/国家级数），兵团并入新疆、跨省不入图（共享口径） */
  const { countsByProvince, nationalByProvince, ranking, crossCount } = useMemo(
    () => aggregateBeltsByProvince(belts),
    [belts],
  );

  /** 省层集群列表：国家级在前、同级按名称（共享口径） */
  const provinceClusters = useMemo(
    () => (selectedProvince ? beltsOfProvince(belts, selectedProvince) : []),
    [belts, selectedProvince],
  );

  const cityChips = useMemo(() => {
    const counts = aggregateBeltsByCity(provinceClusters);
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [provinceClusters]);

  /** 选中城市后，右侧列表只看该市；地图着色仍按全省城市 */
  const listedClusters = useMemo(
    () => (selectedCity ? provinceClusters.filter((c) => c.city === selectedCity) : provinceClusters),
    [provinceClusters, selectedCity],
  );

  const cityCounts = useMemo(() => aggregateBeltsByCity(provinceClusters), [provinceClusters]);
  const nationalInProvince = listedClusters.filter((c) => c.level === "national").length;

  return (
    <div className="space-y-3">
      {/* 面包屑：全国 / 省 / 市，点击可回退 */}
      <div className="flex items-center gap-1.5 text-xs text-slate-500 flex-wrap" aria-live="polite">
        <button
          type="button"
          onClick={() => { setSelectedProvince(null); setSelectedCity(null); }}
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
            <button
              type="button"
              onClick={() => setSelectedCity(null)}
              className={`px-2 py-0.5 rounded-full text-xs font-bold border transition-colors ${
                selectedCity === null
                  ? "bg-teal-600 text-white border-teal-600"
                  : "bg-white text-slate-600 border-slate-200 hover:border-teal-300"
              }`}
            >
              {selectedProvince}
            </button>
          </>
        )}
        {selectedCity && (
          <>
            <span className="text-slate-300">/</span>
            <b className="text-slate-800 px-1">{selectedCity}</b>
          </>
        )}
      </div>

      <section className="grid grid-cols-1 lg:grid-cols-[0.9fr_1.1fr] gap-4">
      {/* ═══ 左：中国地图（省 → 市下钻） ═══ */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col">
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <div className="text-sm font-extrabold text-slate-900">{t("beltSupplierBrowseTitle")}</div>
        </div>
        <div className="text-2xs text-slate-400 px-4 pt-0.5">
          {selectedProvince ? t("beltMapCityHint") : t("beltMapHint")}
        </div>
        <div className="flex-1 flex items-center justify-center px-2 pt-1">
          <ChinaClusterMap
            countsByProvince={countsByProvince}
            selected={selectedProvince}
            onSelectProvince={(name) => { setSelectedProvince(name); setSelectedCity(null); }}
            cityCounts={cityCounts}
            selectedCity={selectedCity}
            onSelectCity={(name) => setSelectedCity(name)}
          />
        </div>
        <div className="flex items-center gap-1.5 px-4 pb-3 text-2xs text-slate-400 flex-wrap">
          <span className="w-3.5 h-2.5 rounded-sm inline-block" style={{ background: "#e2e8f0" }} /> 0
          <span className="w-3.5 h-2.5 rounded-sm inline-block" style={{ background: "#ccfbf1" }} /> 1–10
          <span className="w-3.5 h-2.5 rounded-sm inline-block" style={{ background: "#99f6e4" }} /> 11–20
          <span className="w-3.5 h-2.5 rounded-sm inline-block" style={{ background: "#5eead4" }} /> 21–30
          <span className="w-3.5 h-2.5 rounded-sm inline-block" style={{ background: "#2dd4bf" }} /> 31–40
          <span className="w-3.5 h-2.5 rounded-sm inline-block" style={{ background: "#0f766e" }} /> 41+
        </div>
      </div>

      {/* ═══ 右：下钻面板 ═══ */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col">
        {!selectedProvince ? (
          <>
            <div className="px-4 pt-3.5 pb-2.5 border-b border-slate-100">
              <div className="text-sm font-extrabold text-slate-900">{t("beltMapOverview")}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                {t("beltMapTotalCount", { n: belts.length })} · {t("beltMapProvinces", { n: ranking.length })}
              </div>
            </div>
            {crossCount > 0 && (
              <div className="mx-4 mt-2.5 rounded-lg bg-amber-50 px-3 py-1.5 text-2xs text-amber-700">
                {t("beltMapCrossNote", { n: crossCount })}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-2 px-2 py-1">
              {ranking.map(([prov, n], i) => (
                <button
                  key={prov}
                  type="button"
                  className="w-full flex items-center gap-1.5 px-2 py-1.5 border-b border-slate-50 text-xs hover:bg-slate-50 transition-colors"
                  onClick={() => { setSelectedProvince(prov); setSelectedCity(null); }}
                >
                  <span className="w-4 shrink-0 text-slate-400 font-extrabold text-2xs">{i + 1}</span>
                  <span className="flex-1 min-w-0 text-left font-bold text-slate-700 truncate">{prov}</span>
                  <span className="shrink-0 px-1 py-0.5 rounded bg-teal-50 text-teal-700 font-bold text-2xs">
                    {t("beltLevelNational")} {nationalByProvince[prov] ?? 0}
                  </span>
                  <span className="shrink-0 font-extrabold text-teal-600">{n}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="px-4 pt-3.5 pb-2.5 border-b border-slate-100">
              <div className="text-sm font-extrabold text-slate-900">
                {selectedProvince}
                {selectedCity ? ` / ${selectedCity}` : ""}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {t("beltMapTotalCount", { n: listedClusters.length })} · {t("beltLevelNational")}{" "}
                {nationalInProvince} · {t("beltMapClickFilter")}
              </div>
            </div>
            {cityChips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5 border-b border-slate-50">
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-2xs font-bold text-slate-500">
                  {t("beltCityDist")}
                </span>
                {cityChips.map(([city, n]) => {
                  const active = selectedCity === city;
                  return (
                    <button
                      key={city}
                      type="button"
                      onClick={() => setSelectedCity(active ? null : city)}
                      className={`px-2 py-0.5 rounded-full text-2xs font-bold transition-colors ${
                        active ? "bg-teal-600 text-white" : "bg-slate-50 text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {city} <b className={active ? "text-white" : "text-teal-600"}>{n}</b>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="overflow-y-auto max-h-[340px]">
              {listedClusters.map((c) => {
                const active = beltId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={active}
                    className={`w-full flex items-center gap-2.5 px-4 py-2.5 border-b border-slate-50 text-xs transition-colors ${
                      active ? "bg-teal-50" : "hover:bg-slate-50"
                    }`}
                    onClick={() => onSelectBelt(active ? null : c.id)}
                  >
                    <span className={`flex-1 min-w-0 text-left font-bold truncate ${active ? "text-teal-800" : "text-slate-700"}`}>
                      {c.name}
                    </span>
                    <span className={`shrink-0 px-1.5 py-0.5 rounded text-2xs font-bold ${levelBadgeClass(c.level)}`}>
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
                    {active ? (
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </section>
    </div>
  );
}


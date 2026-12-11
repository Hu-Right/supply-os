/**
 * 产业带名录页（产业集群口径：地区 × 主导产业 × 认定级别）
 * Belt Directory Page
 *
 * @module features/industry-belt/pages/BeltDirectoryPage
 * @description 统计条（按国家级/省级归组 + 覆盖供应商）+ 省份入口 chips（按集群数降序，
 *              点击 = 按该省过滤，等价于 province 筛选的可视化）+ 筛选（级别/名录类型/关键词）
 *              + 集群卡片墙 + 加载更多。首屏由 RSC 直出（initial），翻页走 /api/industry-belts。
 *              认定级别是 program 的派生属性（服务端 beltViewOf 已算好 level 字段），不落库。
 */
import { useState } from "react";
import Link from "next/link";
import { ChevronDown, MapPin, Search, Factory, Building2 } from "lucide-react";
import { useLocale } from "@/core/i18n";
import { Input, Select, Button, EmptyState, LoadingOverlay } from "@/shared/ui";
import type { IndustryBeltItem, BeltLevel } from "../../api";
import { useBeltList } from "../../hooks/useBeltList";

export interface BeltDirectoryInitial {
  belts: IndustryBeltItem[];
  total: number;
  stats: {
    beltTotal: number;
    coveredSuppliers: number;
    byProgram: Record<string, number>;
    byLevel: Record<string, number>;
    byProvince: Record<string, number>;
  };
  provinces: string[];
}

/** 名录类型 → i18n 键（1..4；5+ 预留回落到国家级文案面） */
function programLabelKey(program: number): string {
  return `beltProgram${[1, 2, 3, 4].includes(program) ? program : 1}`;
}

/** 级别徽标配色：国家级 teal / 省级 蓝 */
function levelBadgeClass(level: BeltLevel): string {
  return level === "national" ? "bg-teal-50 text-teal-700" : "bg-sky-50 text-sky-700";
}

export default function BeltDirectoryPage({ initial }: { initial?: BeltDirectoryInitial } = {}) {
  const { t } = useLocale();

  // ── 筛选状态（离散动作，无防抖） ──
  const [level, setLevel] = useState<"" | BeltLevel>("");
  const [program, setProgram] = useState(0);
  const [province, setProvince] = useState("");
  const [keyword, setKeyword] = useState("");

  const { belts, total, loading, setPage, appendPage } = useBeltList({
    level: level || undefined,
    program: program || undefined,
    province: province || undefined,
    keyword: keyword || undefined,
    pageSize: 12,
    initial: initial ? { belts: initial.belts, total: initial.total } : undefined,
  });

  const handleReset = () => {
    setLevel("");
    setProgram(0);
    setProvince("");
    setKeyword("");
    setPage(1);
  };

  const stats = initial?.stats;
  /** 省份入口：按集群数降序（统计口径与列表一致，均为启用带） */
  const provinceEntries = Object.entries(stats?.byProvince ?? {}).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-6">
      <LoadingOverlay visible={loading && (belts.length ?? 0) > 0} />

      {/* ═══ 统计条（按认定级别归组） ═══ */}
      {stats && (
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="text-2xl font-black text-teal-600">{stats.byLevel["national"] ?? 0}</div>
            <div className="text-xs font-bold text-slate-500 mt-1">{t("beltLevelNational")}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="text-2xl font-black text-sky-600">{stats.byLevel["province"] ?? 0}</div>
            <div className="text-xs font-bold text-slate-500 mt-1">{t("beltLevelProvince")}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="text-2xl font-black text-slate-900">{stats.coveredSuppliers}</div>
            <div className="text-xs font-bold text-slate-500 mt-1">{t("beltStatsCovered")}</div>
          </div>
        </div>
      )}

      {/* ═══ 省份入口：按集群数降序，点击 = 按该省过滤（可视化的 province 筛选） ═══ */}
      {provinceEntries.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => { setProvince(""); setPage(1); }}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
              province === "" ? "bg-teal-600 text-white border-teal-600" : "bg-white text-slate-600 border-slate-200 hover:border-teal-300"
            }`}
          >
            {t("beltProvinceAll")}
          </button>
          {provinceEntries.map(([p, n]) => (
            <button
              key={p}
              type="button"
              onClick={() => { setProvince(p); setPage(1); }}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                province === p ? "bg-teal-600 text-white border-teal-600" : "bg-white text-slate-600 border-slate-200 hover:border-teal-300"
              }`}
            >
              {p} <span className="font-black">{n}</span>
            </button>
          ))}
        </div>
      )}

      {/* ═══ 筛选区 ═══ */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-600">
            <Factory className="h-4 w-4" />
          </span>
          <span className="text-sm font-bold text-slate-800">{t("beltFilterTitle")}</span>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <Select
            aria-label={t("beltFilterLevel")}
            value={level}
            onChange={(e) => { setLevel(e.target.value as "" | BeltLevel); setPage(1); }}
            className="sm:w-40"
          >
            <option value="">{t("beltLevelAll")}</option>
            <option value="national">{t("beltLevelNational")}</option>
            <option value="province">{t("beltLevelProvince")}</option>
          </Select>
          <Select
            aria-label={t("beltFilterProgram")}
            value={program}
            onChange={(e) => { setProgram(Number(e.target.value) || 0); setPage(1); }}
            className="sm:w-56"
          >
            <option value={0}>{t("beltProgramAll")}</option>
            <option value={1}>{t("beltProgram1")}</option>
            <option value={2}>{t("beltProgram2")}</option>
            <option value={3}>{t("beltProgram3")}</option>
            <option value={4}>{t("beltProgram4")}</option>
          </Select>
          <Select
            aria-label={t("beltFilterProvince")}
            value={province}
            onChange={(e) => { setProvince(e.target.value); setPage(1); }}
            className="sm:w-40"
          >
            <option value="">{t("beltProvinceAll")}</option>
            {Object.keys(stats?.byProvince ?? {}).map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </Select>
          <Input
            name="beltKeyword"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") setPage(1); }}
            placeholder={t("beltSearchPlaceholder")}
            className="w-full"
          />
          <div className="flex items-center gap-2 shrink-0">
            <Button onClick={() => setPage(1)} variant="primary" className="font-black whitespace-nowrap px-5">
              <Search className="w-4 h-4 me-1" />
              {t("beltSearchBtn")}
            </Button>
            <Button onClick={handleReset} variant="ghost" className="text-slate-500 whitespace-nowrap">
              {t("supplierResetBtn")}
            </Button>
          </div>
        </div>
      </section>

      {/* ═══ 名录卡片墙 ═══ */}
      {loading && belts.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-40 rounded-2xl border border-slate-200 bg-white animate-pulse" />
          ))}
        </div>
      ) : belts.length === 0 ? (
        <EmptyState
          title={t("beltEmptyTitle")}
          description={t("beltEmptyDesc")}
          action={
            <Button variant="outline" onClick={handleReset}>
              {t("supplierResetBtn")}
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {belts.map((belt) => (
            <Link
              key={belt.id}
              href={`/industry-belt/${belt.id}`}
              className="group flex flex-col rounded-2xl border border-slate-200 bg-white p-4 hover:border-teal-300 transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-extrabold text-slate-900 line-clamp-2 flex-1">{belt.name}</h3>
                <span className={`shrink-0 px-2 py-0.5 rounded text-2xs font-bold ${levelBadgeClass(belt.level)}`}>
                  {belt.level === "national" ? t("beltLevelNational") : t("beltLevelProvince")}
                </span>
              </div>
              {belt.industrySummary && (
                <p className="text-xs text-slate-600 line-clamp-2 mt-2">
                  <span className="font-bold text-slate-400 me-1">{t("beltDetailIndustry")}</span>
                  {belt.industrySummary}
                </p>
              )}
              <div className="flex items-center gap-3 mt-auto pt-3 text-xs text-slate-500">
                <span className="flex items-center gap-1">
                  <MapPin className="w-3 h-3" />
                  {[belt.province, belt.city].filter(Boolean).join(" · ") || "—"}
                </span>
                <span className="flex items-center gap-1 font-bold text-teal-600">
                  <Building2 className="w-3 h-3" />
                  {t("beltCardSuppliers", { n: belt.supplierCount })}
                </span>
              </div>
              <div className="text-2xs text-slate-400 mt-1">
                {t(programLabelKey(belt.program))}
                {belt.batch ? ` · ${t("beltDetailBatch")}：${belt.batch}` : ""}
              </div>
            </Link>
          ))}
        </div>
      )}

      {/* ═══ 加载更多 ═══ */}
      {!loading && belts.length > 0 && belts.length < total && (
        <div className="flex justify-center">
          <Button
            onClick={appendPage}
            variant="outline"
            className="gap-2 font-bold text-slate-600 border-slate-300 hover:border-teal-400 hover:text-teal-700"
          >
            {t("beltLoadMore")}
            <ChevronDown className="w-4 h-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

BeltDirectoryPage.displayName = "BeltDirectoryPage";

/**
 * 供应商页面（模块05 设计图还原）— 拆分后主入口
 * Supplier Page — Module 05 Design Mockup
 *
 * @module features/supplier/pages/SupplierPage
 * @description 供应商库（2026-12-11 定稿形态）：统计数据带 + 产业集群地图下钻
 *              （点集群就地筛 belt_id，供应商列表切换为该集群供应商）+ 多轴搜索面板
 *              （行业级联 + 关键词）+ 结果头部（排序/视图切换）+ 供应商卡片网格/列表。
 *              数据通过 useSupplierSearch Hook 走真实API；集群名录由 RSC 直出瘦身条目。
 */
import { useState, useEffect, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Building2, MapPin, Briefcase, ShieldCheck, Tags, X } from "lucide-react";
import { useLocale, pickLocale } from "@/core/i18n";
import { useAuth, useUserId } from "@/core/auth";
import { markPageStart, markPageEnd, useRenderTimer } from "@/core/perf";
import { formatClockHHmm } from "@/shared/utils/format";
import type { Supplier } from "@/types";
import type { BeltMapPoint } from "@/features/industry-belt/api";
import { SupplierCard } from "../../components/SupplierCard";
import { SupplierCardSkeleton } from "../../components/SupplierCardSkeleton";
import { SupplierContactModal } from "@/shared/components/SupplierContactModal";
import { EmptyState, LoadingOverlay } from "@/shared/ui";
import { Button } from "@/shared/ui";
import {
  fetchSupplierContact,
  type SupplierContact,
  type SupplierContactStatus,
} from "@/shared/api/supplier";
import { useSupplierSearch } from "../../hooks/useSupplierSearch";
import { useIndustryCascade } from "../../hooks/useIndustryCascade";
import { useSupplierStats } from "../../hooks/useSupplierStats";
import { useCountUp } from "../../hooks/useCountUp";

import { StatsWall } from "./StatsWall";
import { SearchPanel } from "./SearchPanel";
import { BeltMapDrill } from "./BeltMapDrill";
import { ResultHeader } from "./ResultHeader";

export interface SupplierPageInitial {
  suppliers: Supplier[];
  total: number;
  /** 产业集群地图直出（瘦身条目，全部启用带）；缺省 = 地图段隐藏 */
  belts?: BeltMapPoint[];
}

export default function SupplierPage({
  initial,
}: { initial?: SupplierPageInitial } = {}) {
  const { t, locale } = useLocale();
  const { isVip } = useAuth();
  const userId = useUserId();
  const router = useRouter();

  // ── 搜索状态 ─
  const [searchTerm, setSearchTerm] = useState("");
  /** 行业主轴：选中行业码（门类/大类/中类/小类任一层，空串=全部），直接喂子树筛 */
  const [industryCode, setIndustryCode] = useState("");
  /** 产业集群轴：industry_belt.id（null=全部），与行业轴 AND 交集 */
  const [beltId, setBeltId] = useState<number | null>(null);
  const [sortBy, setSortBy] = useState("newest");
  const [viewMode, setViewMode] = useState<"card" | "list">("card");

  // ── 通过 Hook 获取数据 ──
  const { suppliers, total, loading, setPage, appendPage } = useSupplierSearch({
    locale,
    searchTerm,
    supplierIndustryCode: industryCode,
    beltId: beltId ?? undefined,
    sortBy,
    pageSize: 8,
    initial,
  });

  // ── 产业集群地图数据（RSC 直出瘦身条目；缺省时整段隐藏，页面退化为行业/关键词两轴） ──
  const belts = useMemo(() => initial?.belts ?? [], [initial]);
  const activeBelt = useMemo(
    () => (beltId != null ? belts.find((b) => b.id === beltId) ?? null : null),
    [belts, beltId],
  );

  /** 地图点选集群：就地筛选供应商列表（再点取消）；选中后把结果区滚进视口给可见反馈 */
  const handleSelectBelt = (id: number | null) => {
    setBeltId(id);
    setPage(1);
    if (id != null) {
      requestAnimationFrame(() => {
        document.getElementById("supplier-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  // ── 行业级联下拉：门类→大类→中类→小类，最深选中码回灌 industryCode 即筛 ──
  const industry = useIndustryCascade({
    selectedCode: industryCode,
    onSelect: (v) => {
      setIndustryCode(v);
      setPage(1);
    },
  });

  // ── 弹窗状态 ──
  const [contactModal, setContactModal] = useState<{
    supplier: Supplier;
    status: SupplierContactStatus;
    contact: SupplierContact | null;
  } | null>(null);

  // ── 性能监控 ──
  const firstLoadDoneRef = useRef(false);
  useEffect(() => {
    markPageStart("supplier");
  }, []);
  useEffect(() => {
    if (!firstLoadDoneRef.current && !loading && suppliers.length > 0) {
      firstLoadDoneRef.current = true;
      markPageEnd("supplier", suppliers.length);
    }
  }, [loading, suppliers.length]);
  useRenderTimer("SupplierPage", [loading, suppliers.length]);

  // ── 操作处理 ──
  const handleAiMatch = (supplier: Supplier) => {
    try {
      sessionStorage.setItem("__route_state__", JSON.stringify({ aiMatchSupplier: supplier }));
    } catch {}
    router.push("/crm");
  };

  const handleContact = async (supplier: Supplier) => {
    if (!userId || !isVip) {
      setContactModal({ supplier, status: "vipOnly", contact: null });
      return;
    }
    setContactModal({ supplier, status: "loading", contact: null });
    try {
      const contact = await fetchSupplierContact(supplier.id);
      setContactModal({ supplier, status: "success", contact });
    } catch {
      setContactModal({ supplier, status: "error", contact: null });
    }
  };

  const handleSearch = () => {
    setPage(1);
  };
  const handleReset = () => {
    setSearchTerm("");
    setIndustryCode("");
    setBeltId(null);
    setPage(1);
  };

  // ── 统计数据带：真实数据 + 数字动画 ─
  const realStats = useSupplierStats();
  // 主指标用「收录总数」而不是 searchable（2026-12-04）：SQL 里
  // verified 与 searchable 是同一个表达式（都是 info_review_status='reviewed'），
  // 主指标若取 searchable，这一条统计带会把同一个数字印两遍
  // （「6,728 家可检索供应商 … 6,728 已核验/认证」）。改用 total 后三者互不重复：
  // 收录总数 ⊃ 已核验 ⊃ 已完成品目匹配，读起来是一条包含链。
  const animTotal = useCountUp(realStats.total);
  const animVerified = useCountUp(realStats.verified);
  const animCommodity = useCountUp(realStats.commodityMatched);
  /** 取数失败时 updatedAt 为 null，整段不渲染（不用假时刻冒充新鲜度） */
  const statsUpdatedText = realStats.updatedAt
    ? t("supplierStatUpdated", { time: formatClockHHmm(new Date(realStats.updatedAt)) })
    : null;

  return (
    <div className="space-y-6">
      <LoadingOverlay visible={loading && firstLoadDoneRef.current} />

      <StatsWall
        total={animTotal}
        totalLabel={t("supplierStatTotal")}
        subs={[
          { value: animVerified, label: t("supplierStatVerified"), icon: ShieldCheck },
          { value: animCommodity, label: t("supplierStatCommodity"), icon: Tags },
        ]}
        updatedText={statsUpdatedText}
        loading={realStats.loading}
      />

      {/* ═══ 产业集群地图下钻：点集群就地筛选下方供应商列表（belt_id 轴） ═══ */}
      {belts.length > 0 && (
        <BeltMapDrill belts={belts} beltId={beltId} onSelectBelt={handleSelectBelt} t={t} />
      )}

      {/* 关键词框与行业级联都走「改了条件就回第 1 页」：词框在列表 effect 的依赖里（防抖 300ms
          后落定），停在第 3 页或刚点过「加载更多」（appendMode）时直接打字，hook 会拿新条件的
          第 2 页去追加旧结果，得到一份新旧混排的列表。 */}
      <SearchPanel
        searchTerm={searchTerm}
        setSearchTerm={(v) => {
          setSearchTerm(v);
          setPage(1);
        }}
        industry={industry}
        onSearch={handleSearch}
        onReset={handleReset}
        t={t}
      />

      {/* 结果区锚点：地图点选集群后滚到这里，让筛选生效有可见落点 */}
      <div id="supplier-results" className="space-y-4 scroll-mt-4">
        {/* 当前集群筛选 chip（地图面板滚动走远时的可见状态） */}
        {beltId != null && activeBelt && (
          <div className="flex items-center gap-2 text-xs">
            <span className="font-bold text-slate-400">{t("beltFilterCurrent")}</span>
            <button
              type="button"
              onClick={() => handleSelectBelt(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-600 text-white font-bold hover:bg-teal-700 transition-colors"
            >
              {activeBelt.name}
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        <ResultHeader
          total={total}
          sortBy={sortBy}
          setSortBy={setSortBy}
          viewMode={viewMode}
          setViewMode={setViewMode}
          t={t}
          loading={loading && suppliers.length === 0}
        />
      </div>

      {/* ═══ 供应商展示区 ═══ */}
      {loading && suppliers.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }, (_, i) => (
            <SupplierCardSkeleton key={i} />
          ))}
        </div>
      ) : suppliers.length === 0 ? (
        <EmptyState
          title={t("supplierEmptyTitle")}
          description={t("supplierEmptyDesc")}
          action={
            <Button variant="outline" onClick={handleReset}>
              {t("supplierResetBtn")}
            </Button>
          }
        />
      ) : viewMode === "card" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {suppliers.map((sup) => (
            <SupplierCard
              key={sup.id}
              supplier={sup}
              onAiMatch={handleAiMatch}
              onContact={handleContact}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {suppliers.map((sup) => {
            const name = pickLocale(locale, sup.nameZh, sup.nameEn);
            const products = pickLocale(locale, sup.mainProductsZh, sup.mainProductsEn) ?? [];
            const certs = sup.certifications ?? [];
            const country = pickLocale(locale, sup.countryZh, sup.countryEn);
            const industryName = pickLocale(locale, sup.industryZh, sup.industryEn);
            return (
              <div
                key={sup.id}
                className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-300 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                    <h4 className="text-sm font-extrabold text-slate-900 truncate">{name}</h4>
                    {sup.membershipTier && (
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded text-2xs font-bold text-white ${
                          sup.membershipTier === "gold"
                            ? "bg-amber-500"
                            : sup.membershipTier === "recommended"
                              ? "bg-rose-500"
                              : "bg-teal-500"
                        }`}
                      >
                        {sup.membershipTier === "gold"
                          ? t("supplierGoldMember")
                          : sup.membershipTier === "recommended"
                            ? t("supplierRecommended")
                            : t("supplierCertifiedMember")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {country}
                    </span>
                    <span className="flex items-center gap-1">
                      <Briefcase className="w-3 h-3" />
                      {industryName}
                    </span>
                  </div>
                </div>
                <div
                  className="sm:w-48 text-xs text-slate-600 truncate"
                  title={products.join(", ")}
                >
                  <span className="font-bold text-slate-400 me-1">{t("supplierCoreProducts")}</span>
                  {products.slice(0, 3).join("、")}
                </div>
                <div className="sm:w-36 flex flex-wrap gap-1">
                  {certs.slice(0, 3).map((c, i) => (
                    <span
                      key={i}
                      className="px-1.5 py-0.5 rounded bg-slate-100 text-2xs text-slate-600 font-medium"
                    >
                      {c}
                    </span>
                  ))}
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button
                    onClick={() => router.push(`/supplier/${sup.id}`)}
                    variant="outline"
                    size="sm"
                    className="text-xs font-bold text-slate-700 border-slate-300 hover:border-teal-400 hover:text-teal-700"
                  >
                    {t("supplierViewProfile")}
                  </Button>
                  <Button
                    onClick={() => handleContact(sup)}
                    variant="primary"
                    size="sm"
                    className="text-xs font-bold"
                  >
                    {t("supplierSendInquiry")}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ═══ 加载更多（追加模式） ═══ */}
      {!loading && suppliers.length > 0 && suppliers.length < total && (
        <div className="flex justify-center">
          <Button
            onClick={appendPage}
            variant="outline"
            className="gap-2 font-bold text-slate-600 border-slate-300 hover:border-teal-400 hover:text-teal-700"
          >
            {loading ? t("supplierContactLoading") : t("supplierLoadMore")}
            <ChevronDown className="w-4 h-4" />
          </Button>
        </div>
      )}

      {/* ═══ 弹窗 ═══ */}
      {contactModal && (
        <SupplierContactModal
          supplier={contactModal.supplier}
          status={contactModal.status}
          contact={contactModal.contact}
          onClose={() => setContactModal(null)}
        />
      )}
    </div>
  );
}

SupplierPage.displayName = "SupplierPage";

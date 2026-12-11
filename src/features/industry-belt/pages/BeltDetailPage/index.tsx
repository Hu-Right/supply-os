/**
 * 产业带详情页
 * Belt Detail Page
 *
 * @module features/industry-belt/pages/BeltDetailPage
 * @description 带信息头（名录/批次/地区/主导产业/供应商数）+ 该带供应商卡片网格。
 *              供应商卡片与联系方式弹窗复用 features/supplier 的同一套
 *              （SupplierCard / SupplierContactModal / VIP 门控），交互口径与目录页一致。
 *              首屏由 RSC 直出（initial），加载更多走 /api/industry-belts/[id]/suppliers。
 */
import { useState } from "react";
import Link from "next/link";
import { ChevronDown, MapPin, Building2, ArrowLeft } from "lucide-react";
import { useAuth, useUserId } from "@/core/auth";
import { useLocale } from "@/core/i18n";
import { Button, EmptyState } from "@/shared/ui";
import type { Supplier } from "@/types";
import { SupplierCard } from "@/features/supplier/components/SupplierCard";
import {
  fetchSupplierContact,
  type SupplierContact,
  type SupplierContactStatus,
} from "@/shared/api/supplier";
import { SupplierContactModal } from "@/shared/components/SupplierContactModal";
import type { IndustryBeltItem, BeltLevel } from "../../api";
import { fetchBeltSuppliers } from "../../api";

export interface BeltDetailInitial {
  belt: IndustryBeltItem;
  suppliers: Supplier[];
  total: number;
}

/** 级别徽标配色：国家级 teal / 省级 蓝 */
function levelBadgeClass(level: BeltLevel): string {
  return level === "national" ? "bg-teal-50 text-teal-700" : "bg-sky-50 text-sky-700";
}

/** 名录类型 → i18n 键（1..4；5+ 预留回落到国家级文案面） */
function programLabelKey(program: number): string {
  return `beltProgram${[1, 2, 3, 4].includes(program) ? program : 1}`;
}

export default function BeltDetailPage({ initial }: { initial: BeltDetailInitial }) {
  const { t } = useLocale();
  const { isVip } = useAuth();
  const userId = useUserId();

  const [suppliers, setSuppliers] = useState<Supplier[]>(initial.suppliers);
  const [total, setTotal] = useState(initial.total);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const belt = initial.belt;

  const loadMore = () => {
    if (loading) return;
    setLoading(true);
    fetchBeltSuppliers(belt.id, { page: page + 1, pageSize: 8 })
      .then((result) => {
        setSuppliers((prev) => [...prev, ...result.items]);
        setTotal(result.total);
        setPage((p) => p + 1);
      })
      .catch((e) => {
        console.warn("[BeltDetail] 供应商加载失败:", e);
      })
      .finally(() => setLoading(false));
  };

  // ── 联系方式弹窗（与 /supplier 页同一 VIP 门控口径） ──
  const [contactModal, setContactModal] = useState<{
    supplier: Supplier;
    status: SupplierContactStatus;
    contact: SupplierContact | null;
  } | null>(null);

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

  return (
    <div className="space-y-6">
      {/* ═══ 带信息头 ═══ */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
        <Link
          href="/industry-belt"
          className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-teal-600 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {t("beltBackToDirectory")}
        </Link>
        <div className="flex items-start justify-between gap-3 mt-3">
          <h1 className="text-lg sm:text-xl font-black text-slate-900">{belt.name}</h1>
          <span className={`shrink-0 px-2.5 py-1 rounded text-2xs font-bold ${levelBadgeClass(belt.level)}`}>
            {belt.level === "national" ? t("beltLevelNational") : t("beltLevelProvince")}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 text-xs text-slate-500">
          <span>{t(programLabelKey(belt.program))}</span>
          <span className="flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5" />
            {[belt.province, belt.city].filter(Boolean).join(" · ") || "—"}
          </span>
          {belt.batch && <span>{t("beltDetailBatch")}：{belt.batch}</span>}
          <span className="flex items-center gap-1 font-bold text-teal-600">
            <Building2 className="w-3.5 h-3.5" />
            {t("beltCardSuppliers", { n: belt.supplierCount })}
          </span>
        </div>
        {belt.industrySummary && (
          <p className="text-sm text-slate-600 mt-3">
            <span className="font-bold text-slate-400 me-1">{t("beltDetailIndustry")}</span>
            {belt.industrySummary}
          </p>
        )}
      </section>

      {/* ═══ 带内供应商 ═══ */}
      <h2 className="text-sm font-black text-slate-800">{t("beltDetailSuppliers")}</h2>
      {suppliers.length === 0 ? (
        <EmptyState title={t("beltSuppliersEmptyTitle")} description={t("beltSuppliersEmptyDesc")} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {suppliers.map((sup) => (
              <SupplierCard key={sup.id} supplier={sup} onAiMatch={() => undefined} onContact={handleContact} />
            ))}
          </div>
          {suppliers.length < total && (
            <div className="flex justify-center">
              <Button
                onClick={loadMore}
                variant="outline"
                className="gap-2 font-bold text-slate-600 border-slate-300 hover:border-teal-400 hover:text-teal-700"
              >
                {t("beltLoadMore")}
                <ChevronDown className={loading ? "w-4 h-4 animate-bounce" : "w-4 h-4"} />
              </Button>
            </div>
          )}
        </>
      )}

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

BeltDetailPage.displayName = "BeltDetailPage";

/**
 * 供应商卡片组件（模块05 设计图还原）
 * Supplier Card — Module 05 Design Mockup
 *
 * @module features/supplier/components/SupplierCard
 * @description 按「5-全球供应商库」样图重排：公司图片 + 会员标签 + 收藏/分享 +
 *              公司名/类型 + 核心产品 + 认证 + 资料完整度进度条 + 旧品类码 +
 *              能力标签 + 双按钮（查看企业主页/发询盘）。
 */
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Bookmark, Share2, Factory } from "lucide-react";
import { useLocale, pickLocale } from "@/core/i18n";
import { Button, Card } from "@/shared/ui";
import type { Supplier } from "@/types";

export interface SupplierCardProps {
  supplier: Supplier;
  onAiMatch: (supplier: Supplier) => void;
  onContact: (supplier: Supplier) => void;
}

/** 会员标签样式映射 */
const TIER_BADGE: Record<string, { bg: string; text: string; border: string; labelKey: string }> = {
  certified: { bg: "bg-teal-500", text: "text-white", border: "border-teal-500", labelKey: "supplierCertifiedMember" },
  gold: { bg: "bg-amber-500", text: "text-white", border: "border-amber-500", labelKey: "supplierGoldMember" },
  recommended: { bg: "bg-rose-500", text: "text-white", border: "border-rose-500", labelKey: "supplierRecommended" },
};

export function SupplierCard({ supplier, onContact }: SupplierCardProps) {
  const { t, locale } = useLocale();
  const router = useRouter();

  const name = pickLocale(locale, supplier.nameZh, supplier.nameEn);
  const initial = name.trim().charAt(0).toUpperCase();
  const products = pickLocale(locale, supplier.mainProductsZh, supplier.mainProductsEn) ?? [];
  const certs = supplier.certifications ?? supplier.complianceLabelsZh ?? [];
  const tags = supplier.capabilityTags ?? [];
  const completeness = supplier.dataCompleteness ?? 0;
  // 行业：有标准码走权威树（supplier.industry_code → industry_nodes），无码回落自填文本；
  // 两者占同一个位置，不把两个口径并排给用户看
  const industryName = pickLocale(locale, supplier.industryZh, supplier.industryEn);
  const industryPath = (locale === "zh" ? supplier.industryPathZh : supplier.industryPathEn) ?? [];
  const extraIndustryTags = (supplier.industryTags ?? []).slice(1, 3);
  const tier = supplier.membershipTier;
  const tierStyle = tier ? TIER_BADGE[tier] : null;

  return (
    <Card interactive className="flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden p-0">
      {/* ─ 顶部图片区 ── */}
      <div className="relative h-36 bg-gradient-to-br from-slate-100 to-slate-200 overflow-hidden">
        {supplier.imageUrl ? (
          <img src={supplier.imageUrl} alt={name} className="w-full h-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-secondary-100 via-secondary-50 to-primary-50">
            {initial ? (
              <span className="text-3xl font-black text-secondary-400" aria-hidden="true">{initial}</span>
            ) : (
              <Factory className="w-12 h-12 text-secondary-300" aria-hidden="true" />
            )}
          </div>
        )}
        {/* 会员标签（左上角） */}
        {tierStyle && (
          <span className={`absolute top-2 left-2 px-2 py-0.5 rounded text-2xs font-bold ${tierStyle.bg} ${tierStyle.text}`}>
            {t(tierStyle.labelKey)}
          </span>
        )}
        {/* 收藏 + 分享（右上角） */}
        <div className="absolute top-2 right-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); alert(t("procurement_comingSoon")); }}
            className="p-1.5 rounded-full bg-white/80 backdrop-blur-sm text-slate-500 hover:text-rose-500 transition-colors"
            aria-label={t("detail_collect")}
          >
            <Bookmark className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); alert(t("procurement_comingSoon")); }}
            className="p-1.5 rounded-full bg-white/80 backdrop-blur-sm text-slate-500 hover:text-teal-600 transition-colors"
            aria-label={t("detail_share")}
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ── 内容区 ── */}
      <div className="flex-1 p-4 space-y-3">
        {/* 公司名 + 类型 */}
        <div className="flex items-start justify-between gap-2">
          <h4 className="text-sm font-extrabold text-slate-900 line-clamp-1 flex-1">{name}</h4>
        </div>

        {/* 核心产品 */}
        {products.length > 0 && (
          <p className="text-xs text-slate-600 line-clamp-1">
            <span className="font-bold text-slate-400 me-1">{t("supplierCoreProducts")}</span>
            {products.slice(0, 3).join("、")}
          </p>
        )}

        {/* 行业（标准口径优先，带国标路径提示）*/}
        {industryName && (
          <p
            className="text-xs text-slate-600 line-clamp-1"
            title={industryPath.length > 1 ? industryPath.join(" / ") : undefined}
          >
            <span className="font-bold text-slate-400 me-1">{t("supplierTabIndustry")}</span>
            {industryName}
            {supplier.industryCode && (
              <span className="ms-1 text-2xs text-teal-600 font-medium">{t("supplierIndustryStandard")}</span>
            )}
          </p>
        )}

        {/* 多行业挂靠（除主标签外的其余行业，最多 2 个）*/}
        {extraIndustryTags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {extraIndustryTags.map((tag) => (
              <span key={tag.code} className="px-1.5 py-0.5 rounded bg-slate-100 text-2xs text-slate-600 font-medium">
                {pickLocale(locale, tag.nameZh, tag.nameEn)}
              </span>
            ))}
          </div>
        )}

        {/* 归属产业带（国家级产业集群口径；按认定级别配色，点击进带详情页，最多展示 2 个）*/}
        {(supplier.belts ?? []).length > 0 && (
          <div className="flex flex-wrap gap-1">
            {supplier.belts!.slice(0, 2).map((belt) => (
              <Link
                key={belt.id}
                href={`/industry-belt/${belt.id}`}
                title={`${belt.level === "national" ? t("beltLevelNational") : t("beltLevelProvince")} · ${belt.name}`}
                className={`px-1.5 py-0.5 rounded text-2xs font-medium transition-colors ${
                  belt.level === "national"
                    ? "bg-teal-50 text-teal-700 hover:bg-teal-100"
                    : "bg-sky-50 text-sky-700 hover:bg-sky-100"
                }`}
                onClick={(e) => e.stopPropagation()}
              >
                {belt.name}
              </Link>
            ))}
          </div>
        )}

        {/* 认证 */}
        {certs.length > 0 && (
          <div className="flex flex-wrap gap-1">
            <span className="text-2xs font-bold text-slate-400 shrink-0">{t("supplierCertification")}</span>
            {certs.slice(0, 4).map((c, i) => (
              <span key={i} className="px-1.5 py-0.5 rounded bg-slate-100 text-2xs text-slate-600 font-medium">{c}</span>
            ))}
          </div>
        )}

        {/* 资料完整度进度条 */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-2xs font-bold text-slate-400">{t("supplierDataCompleteness")}</span>
            <span className="text-2xs font-bold text-teal-600">{completeness}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-teal-400 to-teal-600 transition-all"
              style={{ width: `${completeness}%` }}
            />
          </div>
        </div>

        {/* 能力标签 */}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tags.slice(0, 3).map((tag, i) => (
              <span key={i} className="px-1.5 py-0.5 rounded bg-teal-50 text-2xs text-teal-700 font-medium">{tag}</span>
            ))}
          </div>
        )}
      </div>

      {/* ── 底部按钮 ─ */}
      <div className="flex gap-2 p-4 pt-0">
        <Button
          onClick={() => router.push(`/supplier/${supplier.id}`)}
          variant="outline"
          size="sm"
          className="flex-1 text-xs font-bold text-slate-700 border-slate-300 hover:border-teal-400 hover:text-teal-700"
        >
          {t("supplierViewProfile")}
        </Button>
        <Button
          onClick={() => onContact(supplier)}
          variant="primary"
          size="sm"
          className="flex-1 text-xs font-bold"
        >
          {t("supplierSendInquiry")}
        </Button>
      </div>
    </Card>
  );
}

SupplierCard.displayName = "SupplierCard";

/**
 * 首页三栏 — 公告滚动卡（热门商机 / 最新 RFQ 共用体）
 *
 * @module features/home/components/content/NoticeScrollCard
 * @description 2026-12-03 切新主表 notice：字段直接用 id / title_orig /
 *              procurement_type / amount_value / deadline_at，不再经过
 *              notice_public 的旧视图；公开面只展示 title_orig，不展示 title_zh。
 *              hot 显示国家旗 + 采购类型徽章（teal），rfq 显示询价徽章（blue）。
 */
import { CountryFlag } from "@/shared/ui";
import { getCountryDisplayName } from "@/shared/data/countryNames";
import { formatNoticeAmount } from "@/shared/utils/noticeDisplay";
import { formatNoticeDeadlineV2, noticeDeadlineTypeLabelKey, procurementTypeLabel } from "@/shared/utils/notice-v2";
import type { HomeNoticeCard } from "@/types/home-notice";

type TFn = (key: string, params?: Record<string, string | number>) => string;

/** 公告滚动卡：hot（teal 徽章）/ rfq（blue 询价徽章） */
export function NoticeScrollCard({
  notice,
  locale,
  t,
  variant,
}: {
  notice: HomeNoticeCard;
  locale: string;
  t: TFn;
  variant: "hot" | "rfq";
}) {
  const isRfq = variant === "rfq";
  const hover = isRfq ? "group-hover:text-blue-700" : "group-hover:text-teal-700";
  const hoverBtn = isRfq
    ? "group-hover:border-blue-400 group-hover:text-blue-700"
    : "group-hover:border-teal-400 group-hover:text-teal-700";

  const typeLabel = procurementTypeLabel(notice.procurementType, locale);
  const deadlineValue = formatNoticeDeadlineV2(
    notice.deadlineAt,
    notice.deadlinePrecision,
    notice.timezoneSource,
  );
  // 报名截止（5）/ 框架到期（6）要带前缀；没有截止时间时连前缀一起不显示
  const deadlineTypeKey = noticeDeadlineTypeLabelKey(notice.deadlineType);
  const deadlinePrefix = deadlineTypeKey
    ? `${t(deadlineTypeKey)}${locale === "zh" ? "：" : ": "}`
    : "";
  const deadlineText = deadlineValue ? `${deadlinePrefix}${deadlineValue}` : "";
  const buyer = locale === "zh"
    ? (notice.buyerNameZh || notice.buyerNameRaw || "")
    : (notice.buyerNameRaw || "");
  const country = notice.countryCode ? getCountryDisplayName(notice.countryCode, locale) : "";
  const amount = formatNoticeAmount(notice.amountValue, notice.amountCurrency, locale, true);
  // 详情 URL 直接用新 id；详情接口已切 notice
  const href = `/procurement/notice/${notice.id}/detail?from=%2Fprocurement`;

  return (
    <a href={href} className="block group py-4">
      <div className="flex items-center gap-2">
        {isRfq ? (
          <span className="px-2 py-0.5 rounded border border-blue-200 bg-blue-50 text-2xs font-bold text-blue-700">
            {t("homeRfqBadge")}
          </span>
        ) : (
          <>
            <CountryFlag name={notice.countryCode || ""} />
            {typeLabel && (
              <span className="px-2 py-0.5 rounded border border-teal-200 bg-teal-50 text-2xs font-bold text-teal-700">
                {typeLabel}
              </span>
            )}
          </>
        )}
        <span className={`ml-auto text-xs shrink-0 ${isRfq ? "text-slate-400" : "text-amber-600"}`}>
          {deadlineText}
        </span>
      </div>
      <p className={`text-[15px] font-extrabold text-slate-900 ${hover} transition-colors line-clamp-2 mt-2`}>
        {notice.titleOrig}
      </p>
      <p suppressHydrationWarning className="text-xs text-slate-500 mt-1.5 truncate">
        {isRfq ? [buyer, country].filter(Boolean).join(" / ") : [country, buyer].filter(Boolean).join(" / ")}
      </p>
      <div className="flex items-center justify-between mt-2">
        {amount ? (
          <span className="text-sm font-semibold text-slate-800">{t("homeBudgetPrefix")}{amount}</span>
        ) : <span />}
        <span className={`shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 ${hoverBtn} transition-colors`}>
          {t("homeViewDetail")}
        </span>
      </div>
    </a>
  );
}

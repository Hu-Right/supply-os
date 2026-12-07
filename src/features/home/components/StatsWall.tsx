/**
 * 实时数字墙 — 4 个规模指标
 * Stats Wall — 4 Real-time Scale Indicators
 *
 * @module features/home/components/StatsWall
 * @description 消费 useHomeStats 统一数据源，纯展示组件，
 *              每个指标带数字跳动动画；支持服务端直出初值（首帧即真实数字）。
 */
import { memo, useEffect, useState } from "react";
import { Search, Globe, TrendingUp, ShieldCheck } from "lucide-react";
import { useLocale } from "@/core/i18n";
import { useCountUp } from "@/shared/hooks/useCountUp";
import { useHomeStats, type HomeStatsData } from "../hooks/useHomeStats";
import { formatPlainNumber } from "@/shared/utils/format";

/** 单个统计卡片 — 带数字跳动动画；未取到可信数据时显示「—」而不是 0 */
function StatCard({ label, value, icon: Icon, color, resolved }: {
  label: string; value: number; icon: typeof Globe; color: string; resolved: boolean;
}) {
  const animatedValue = useCountUp(value);
  /**
   * 首帧露出控制：SSR HTML 里必须是真实数字（爬虫不执行 JS），
   * 但浏览器在有 JS 时先用 data-countup="pending" 隐藏，等水合归零后再露出 0，
   * 避免「先看到终值、再跳回 0」的闪跳；无 JS 时没有 html.js 类，数字正常可见。
   */
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    setRevealed(true);
  }, []);

  return (
    <div className="text-center group">
      <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-slate-100 mb-2 group-hover:bg-slate-200 transition-colors">
        <Icon className={`w-5 h-5 ${color}`} />
      </div>
      <p data-countup={revealed ? "ready" : "pending"} className="text-2xl md:text-3xl font-extrabold text-slate-900">
        {resolved ? formatPlainNumber(animatedValue) : "—"}
      </p>
      <p className="text-xs font-bold text-slate-700 mt-1">{label}</p>
    </div>
  );
}

/** 实时数字墙 — 消费 useHomeStats，展示组件（initialHome 为服务端直出初值；memo 隔离父层重渲染） */
export const StatsWall = memo(function StatsWall({ initialHome }: { initialHome?: Partial<HomeStatsData> } = {}) {
  const { t } = useLocale();
  const { noticeActive, noticeTodayNew, countryCount, supplierTotal, resolved } = useHomeStats(initialHome);

  const stats = [
    { label: t("homeStatTotal"), value: noticeActive, icon: Globe, color: "text-teal-600" },
    { label: t("homeStatDaily"), value: noticeTodayNew, icon: TrendingUp, color: "text-blue-600" },
    { label: t("homeStatSources"), value: countryCount, icon: Search, color: "text-purple-600" },
    { label: t("homeStatSuppliers"), value: supplierTotal, icon: ShieldCheck, color: "text-emerald-600" },
  ];

  return (
    <section className="bg-white border-b border-slate-200 py-10 px-4">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-2 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {stats.map((s, i) => (
          <StatCard key={i} {...s} resolved={resolved} />
        ))}
      </div>
    </section>
  );
});

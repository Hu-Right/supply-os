/**
 * 平台介绍 — Hero 区 + 数据指标
 * About Hero — Platform intro + scale metrics
 *
 * @module features/home/components/about/AboutHero
 * @description 品牌标语 + 4 个核心数据指标卡片，消费 useHomeStats。
 */
import { formatCompactNumber } from "@/shared/utils/format";
import { useLocale } from "@/core/i18n";
import { useHomeStats, type HomeStatsData } from "../../hooks/useHomeStats";

/**
 * 全球公共采购规模的数据口径脚注。
 *
 * 不放进 i18n：这是引用第三方统计的报告口径句，站点为单语中文（ADR-0024），
 * 修改需要同步数据来源与法务口径，不该跟着界面语言走。
 */
// i18n-allow: 第三方统计来源引用，中文站单语，改动需同步数据来源与法务口径
const DATA_SOURCE_NOTE =
  "数据口径：全球公共采购年度支出约 13 万亿美元（Open Contracting Partnership 估算），约占全球 GDP 的 12%（世界银行 Bosio & Djankov，2020 年对 190 个国家的测算）；平台规模数字为站内实时统计，口径见「常见问题」。";

export function AboutHero({ initialHome }: { initialHome?: Partial<HomeStatsData> } = {}) {
  const { t } = useLocale();
  const { noticeActive, countryCount, certifiedSupplierCount, resolved } =
    useHomeStats(initialHome);

  const metrics = [
    {
      value: resolved ? formatCompactNumber(noticeActive) : "—",
      label: t("aboutM1Label"),
      sub: t("aboutM1Sub"),
    },
    // 不再拼 "+"：countryCount 已是精确计数（首页数字墙同一个数）。
    // 拼加号会把「正好 200」说成「超过 200」，与数字墙的 200 自相矛盾。
    {
      value: resolved ? countryCount.toLocaleString("zh-CN") : "—",
      label: t("aboutM2Label"),
      sub: t("aboutM2Sub"),
    },
    {
      value: resolved ? formatCompactNumber(certifiedSupplierCount) : "—",
      label: t("aboutM3Label"),
      sub: t("aboutM3Sub"),
    },
    // 第三方可核查口径，不再自算：全球公共采购年支出约 13 万亿美元
    // （Open Contracting Partnership 估算），占全球 GDP 约 12%
    // （世界银行 Bosio & Djankov 2020 对 190 国的测算）。注释见数据墙下方脚注。
    { value: "13万亿$", label: t("aboutM4Label"), sub: t("aboutM4Sub") },
  ];

  return (
    <>
      {/* ── Hero 区 ── */}
      <div className="max-w-5xl mx-auto px-6 sm:px-8 lg:px-8 pt-20 pb-12 md:pt-28 md:pb-16 text-center">
        <p className="text-5xl font-semibold text-teal-600 tracking-widest uppercase mb-5">
          {t("aboutBrand")}
        </p>
        <h2 className="text-2xl sm:text-3xl md:text-4xl font-semibold text-neutral-900 tracking-tight leading-tight">
          {t("aboutHeroTitleA")}
          <br className="hidden sm:block" />
          <span className="text-teal-600"> {t("aboutHeroTitleB")}</span>
        </h2>
        <p className="mt-6 text-base md:text-lg text-neutral-500 max-w-2xl mx-auto leading-relaxed">
          {t("aboutHeroDesc")}
        </p>
      </div>

      {/* ── 数据指标 ── */}
      <div className="max-w-4xl mx-auto px-6 sm:px-8 lg:px-8 pb-20 md:pb-24">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {metrics.map((m) => (
            <div
              key={m.label}
              className="rounded-2xl border border-neutral-100 bg-white p-6 md:p-7 text-center shadow-sm"
            >
              <p className="text-2xl md:text-3xl font-bold text-teal-600 tracking-tight">
                {m.value}
              </p>
              <p className="mt-2 text-sm font-semibold text-neutral-800">{m.label}</p>
              <p className="mt-1 text-xs text-neutral-400">{m.sub}</p>
            </div>
          ))}
        </div>
        {/* 数据口径脚注：13 万亿$ 原为站内自算值，AI 无法核对会被判为「无来源数字」。
            改为第三方可查口径后，把来源直接印在页面上（ADR-0023：结构化数据只描述页面
            已展示的事实，所以来源必须可见，不能只写进 JSON-LD）。 */}
        <p className="mt-8 text-xs leading-relaxed text-neutral-400">{DATA_SOURCE_NOTE}</p>
      </div>
    </>
  );
}

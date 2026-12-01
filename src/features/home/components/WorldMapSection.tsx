/**
 * 全球商机地图区块
 * World Map Section
 *
 * @module features/home/components/WorldMapSection
 * @description 薄壳组件：通过 useHomeStats 统一取国家数据，交给 WorldGlowMap 绘制
 *              「点密度图」。
 *
 *              浅色版（C 方案）：白底、陆地用中性浅灰（无绿色倾向），光点用品牌深青，
 *              密度越高颜色越深，与浅色主页保持一致。
 */
import { memo } from "react";
import { Globe } from "lucide-react";
import { useLocale } from "@/core/i18n";
import { WorldGlowMap } from "./WorldGlowMap";
import { useHomeStats, type HomeStatsData } from "../hooks/useHomeStats";

/** 全球商机地图区块（initialHome 为服务端直出初值；memo 隔离父层重渲染） */
export const WorldMapSection = memo(function WorldMapSection({ initialHome }: { initialHome?: Partial<HomeStatsData> } = {}) {
  const { t } = useLocale();
  const { countries } = useHomeStats(initialHome);

  return (
    <section className="relative -mx-4 py-8 sm:-mx-6 sm:py-12 lg:-mx-8" data-testid="world-map-section">
      <div className="relative border-y border-slate-100 bg-white">

        <div className="relative mx-auto max-w-[1600px] px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-3 pt-8 sm:pt-10">
            <div>
              <h2 className="flex items-center gap-2 text-xl font-extrabold text-slate-900">
                <Globe className="h-5 w-5 text-teal-600" />
                {t("homeWorldMapTitle")}
              </h2>
              <p className="mt-1 text-xs text-slate-500">{t("homeWorldMapSubtitle")}</p>
            </div>
          </div>
          <WorldGlowMap countries={countries} />
          <div className="h-8 sm:h-10" />
        </div>
      </div>
    </section>
  );
});

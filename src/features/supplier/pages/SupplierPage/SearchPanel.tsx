/**
 * 搜索面板 — 行业级联主轴 + 关键词框
 * @module features/supplier/pages/SupplierPage/SearchPanel
 * @description 供应商库的检索面板（2026-12-11 定稿）：产业集群主轴已升级为页面上方的
 *              地图下钻（BeltMapDrill，点集群就地筛 belt_id），这里保留另外两条轴：
 *
 *   ── 行业：四级级联（门类→大类→中类→小类），子树前缀筛。
 *   ── 关键词：一个框同时搜公司名 + 产品。
 *   两轴与地图选中的集群（belt_id）是 AND 交集。
 */
import { Layers3, Search } from "lucide-react";
import { Input, Button } from "@/shared/ui";
import { IndustryLevelSelector } from "./IndustryLevelSelector";
import type { IndustryCascade } from "../../hooks/useIndustryCascade";

interface SearchPanelProps {
  searchTerm: string;
  setSearchTerm: (v: string) => void;
  /** 行业级联：四级选项 + 选中链 + 变更回调 + 门类落定标记 */
  industry: IndustryCascade;
  onSearch: () => void;
  onReset: () => void;
  /** i18n 翻译函数 */
  t: (key: string, params?: Record<string, string | number>) => string;
}

export function SearchPanel({
  searchTerm, setSearchTerm,
  industry,
  onSearch, onReset, t,
}: SearchPanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
      {/* ═══ 主轴：行业（四级级联，子树筛） ═══ */}
      <div className="space-y-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-600">
            <Layers3 className="h-4 w-4" />
          </span>
          <span className="text-sm font-bold text-slate-800">{t("supplierTabIndustry")}</span>
        </div>
        <IndustryLevelSelector
          levels={industry.levels}
          selectedKeys={industry.selectedKeys}
          onChange={industry.onChange}
          loaded={industry.loaded}
        />
      </div>

      <div className="border-t border-slate-100" role="presentation" />

      {/* ═══ 关键词检索：一个框同时搜公司名 + 产品/关键词（与行业轴、集群轴 AND 交集） ═══ */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-slate-500 shrink-0">{t("supplierSearchTab")}</span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <Input
            name="supplierKeyword"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") onSearch(); }}
            placeholder={t("supplierSearchPlaceholder2")}
            className="w-full"
          />
          <div className="flex items-center gap-2 shrink-0">
            <Button onClick={onSearch} variant="primary" className="font-black whitespace-nowrap px-5">
              <Search className="w-4 h-4 me-1" />
              {t("supplierSearchBtn")}
            </Button>
            <Button onClick={onReset} variant="ghost" className="text-slate-500 whitespace-nowrap">
              {t("supplierResetBtn")}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

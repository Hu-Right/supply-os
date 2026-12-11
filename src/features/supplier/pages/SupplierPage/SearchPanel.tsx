/**
 * 搜索面板 — 行业级联下拉（门类 → 大类 → 中类 → 小类）+ 关键词框
 * @module features/supplier/pages/SupplierPage/SearchPanel
 * @description 2026-10-12：行业筛选从「门类 chip + 行业关键词框」改成商机页那种逐级下拉。
 *              上半是四级级联（读完整分类树，零挂靠节点同样可选），下半是一个关键词框，
 *              同时搜公司名与产品/关键词（服务端 OR 合并），语义是「在已选行业里搜」。
 *
 *              为什么换成下拉而不是 chip：门类一层铺 chip 尚可，但大类以下靠关键词框命中
 *              既不直观也猜不到词；逐级下拉让「门类→大类→中类→小类」的下钻变成纯点选，
 *              与全球商机页的品目分类交互一致，两套页面的筛选心智统一。
 *
 *              级联的选项装载、选中态推导与「清空退回上一级」都在 useIndustryCascade 里，
 *              本组件只负责渲染与把变更透出去。
 */
import { useEffect, useMemo, useState } from "react";
import { Layers3, Search, Factory } from "lucide-react";
import { Input, Button, SearchableSelect } from "@/shared/ui";
import { IndustryLevelSelector } from "./IndustryLevelSelector";
import type { IndustryCascade } from "../../hooks/useIndustryCascade";
import { fetchIndustryBeltOptions, type BeltLevel, type IndustryBeltItem } from "@/features/industry-belt/api";

interface SearchPanelProps {
  searchTerm: string;
  setSearchTerm: (v: string) => void;
  /** 行业级联：四级选项 + 选中链 + 变更回调 + 门类落定标记 */
  industry: IndustryCascade;
  /** 产业带筛选：选中 id（null=全部） */
  beltId: number | null;
  setBeltId: (v: number | null) => void;
  onSearch: () => void;
  onReset: () => void;
  /** i18n 翻译函数 */
  t: (key: string, params?: Record<string, string | number>) => string;
}

export function SearchPanel({
  searchTerm, setSearchTerm,
  industry,
  beltId, setBeltId,
  onSearch, onReset, t,
}: SearchPanelProps) {
  // 产业带选项一次性拉全量名录（客户端过滤；apiCached 10 分钟缓存）
  const [beltOptions, setBeltOptions] = useState<IndustryBeltItem[]>([]);
  useEffect(() => {
    fetchIndustryBeltOptions()
      .then((r) => setBeltOptions(r.items))
      .catch(() => setBeltOptions([]));
  }, []);

  // ── 产业带动线 chips：级别/省份归组 → 产业带快选（点选即 belt_id 筛选，与下拉同源互为补充） ──
  const [levelChip, setLevelChip] = useState<"" | BeltLevel>("");
  const [provinceChip, setProvinceChip] = useState("");
  /** 省份入口：按带数降序（与名录页统计同一口径：启用带） */
  const provinceEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of beltOptions) {
      if (!b.province) continue;
      counts.set(b.province, (counts.get(b.province) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [beltOptions]);
  /** 被级别/省份 chips 收窄后的可选带（按归属供应商数降序，截前 10；选中项不受截断） */
  const offeredBelts = useMemo(() => {
    const list = beltOptions
      .filter((b) => (levelChip ? b.level === levelChip : true))
      .filter((b) => (provinceChip ? b.province === provinceChip : true))
      .sort((a, b) => b.supplierCount - a.supplierCount);
    const top = list.slice(0, 10);
    if (beltId != null && !top.some((b) => b.id === beltId)) {
      const selected = beltOptions.find((b) => b.id === beltId);
      if (selected) top.unshift(selected);
    }
    return top;
  }, [levelChip, provinceChip, beltOptions, beltId]);

  const toggleBelt = (id: number) => setBeltId(beltId === id ? null : id);

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
      {/* ═══ 行业主轴：四级级联下拉 ═══ */}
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

      {/* ═══ 产业带：国家级产业集群口径（地区动线：级别/省份 → 产业带 → 供应商） ═══ */}
      <div className="space-y-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
            <Factory className="h-4 w-4" />
          </span>
          <span className="text-sm font-bold text-slate-800">{t("beltFilterTitle")}</span>
        </div>

        {/* 第一层：认定级别 + 省份入口（收窄可选带） */}
        <div className="flex flex-wrap items-center gap-2">
          <Chip active={levelChip === ""} onClick={() => setLevelChip("")}>{t("beltLevelAll")}</Chip>
          <Chip active={levelChip === "national"} onClick={() => setLevelChip("national")}>{t("beltLevelNational")}</Chip>
          <Chip active={levelChip === "province"} onClick={() => setLevelChip("province")}>{t("beltLevelProvince")}</Chip>
          <span className="mx-1 h-4 w-px bg-slate-200" role="presentation" />
          <Chip active={provinceChip === ""} onClick={() => setProvinceChip("")}>{t("beltProvinceAll")}</Chip>
          {provinceEntries.slice(0, 8).map(([p, n]) => (
            <Chip key={p} active={provinceChip === p} onClick={() => setProvinceChip(provinceChip === p ? "" : p)}>
              {p} <span className="font-black">{n}</span>
            </Chip>
          ))}
        </div>

        {/* 第二层：产业带快选（点选即筛选供应商，再点取消） */}
        {offeredBelts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {offeredBelts.map((b) => (
              <Chip
                key={b.id}
                active={beltId === b.id}
                onClick={() => toggleBelt(b.id)}
                tone={b.level === "province" ? "sky" : "teal"}
                title={`${b.level === "national" ? t("beltLevelNational") : t("beltLevelProvince")} · ${b.name}`}
              >
                {b.name}
              </Chip>
            ))}
          </div>
        )}

        {/* 精确搜索全量名录（chips 之外的长尾） */}
        <SearchableSelect
          options={beltOptions.map((b) => ({ value: b.id, label: b.name }))}
          value={beltId}
          onChange={(v) => setBeltId(v == null ? null : Number(v))}
          placeholder={t("beltSelectPlaceholder")}
        />
      </div>

      <div className="border-t border-slate-100" role="presentation" />

      {/* ═══ 关键词检索：一个框同时搜公司名 + 产品/关键词 ═══ */}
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

/** 产业带动线用的小圆角 chip：active 实底、闲置描边；tone 决定主色（级别/省份行 slate、产业带行按级别 teal/sky） */
function Chip({
  active,
  onClick,
  tone = "slate",
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  tone?: "slate" | "teal" | "sky";
  title?: string;
  children: React.ReactNode;
}) {
  const activeCls =
    tone === "sky" ? "bg-sky-600 text-white border-sky-600" : "bg-teal-600 text-white border-teal-600";
  const idleCls =
    tone === "sky"
      ? "bg-white text-sky-700 border-sky-200 hover:border-sky-400"
      : tone === "teal"
        ? "bg-white text-teal-700 border-teal-200 hover:border-teal-400"
        : "bg-white text-slate-600 border-slate-200 hover:border-teal-300";
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-colors ${active ? activeCls : idleCls}`}
    >
      {children}
    </button>
  );
}

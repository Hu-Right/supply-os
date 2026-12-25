"use client";

// i18n-allow-file: ISIC Rev.5 行业分类树（内部预览）
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { ISIC_REV5_TREE, type IsicNode } from "@/shared/data/isicRev5";

const LEVEL_META = {
  1: { label: "门类", badge: "bg-teal-50 text-teal-700 ring-teal-200" },
  2: { label: "大类", badge: "bg-blue-50 text-blue-700 ring-blue-200" },
  3: { label: "中类", badge: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  4: { label: "小类", badge: "bg-slate-100 text-slate-600 ring-slate-200" },
} as const;

/** 扁平索引 + 父级名称链，供搜索时显示所属门类 / 大类。 */
const SEARCH_INDEX = (() => {
  const out: { node: IsicNode; path: string }[] = [];
  const walk = (node: IsicNode, path: string[]) => {
    const next = [...path, node.nameZh];
    out.push({ node, path: next.join(" › ") });
    node.children?.forEach((child) => walk(child, next));
  };
  ISIC_REV5_TREE.forEach((section) => walk(section, []));
  return out;
})();

export default function IsicTree() {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(["A", "01"]));
  const [q, setQ] = useState("");

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    return SEARCH_INDEX.filter(({ node, path }) => {
      return (
        node.code.toLowerCase().includes(needle) ||
        node.nameZh.toLowerCase().includes(needle) ||
        node.nameEn.toLowerCase().includes(needle) ||
        path.toLowerCase().includes(needle)
      );
    }).slice(0, 120);
  }, [q]);

  function toggle(code: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  function renderNode(node: IsicNode, depth = 0) {
    const hasChildren = Boolean(node.children?.length);
    const isOpen = expanded.has(node.code);
    const meta = LEVEL_META[node.level];
    return (
      <div key={node.code}>
        <button
          type="button"
          onClick={() => hasChildren && toggle(node.code)}
          className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition hover:bg-slate-50 ${hasChildren ? "cursor-pointer" : "cursor-default"}`}
          style={{ paddingLeft: depth === 0 ? 12 : 14 + depth * 22 }}
          aria-expanded={hasChildren ? isOpen : undefined}
        >
          <span className="mt-0.5 flex h-5 w-4 shrink-0 items-center justify-center text-slate-400">
            {hasChildren ? (isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />) : <span className="block h-1 w-1 rounded-full bg-slate-300" />}
          </span>
          <span className={`mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1 ring-inset ${meta.badge}`}>{meta.label}</span>
          <span className="w-14 shrink-0 font-mono text-xs font-bold text-slate-500 sm:w-16">{node.code}</span>
          <span className="min-w-0 flex-1">
            <span className={`block ${node.level === 1 ? "text-[15px] font-bold" : node.level === 2 ? "text-sm font-semibold" : "text-sm"} text-slate-800`}>{node.nameZh}</span>
            <span className="mt-0.5 block text-[11px] leading-4 text-slate-400">{node.nameEn}</span>
          </span>
          {hasChildren ? <span className="mt-0.5 shrink-0 text-[11px] text-slate-400">{node.children!.length} 项</span> : null}
        </button>
        {hasChildren && isOpen ? (
          <div className="ml-4 border-l border-slate-100 pl-1">
            {node.children!.map((child) => renderNode(child, depth + 1))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6">
        <div>
          <h2 className="text-base font-bold text-slate-900">行业分类树</h2>
          <p className="mt-0.5 text-xs text-slate-500">共 {ISIC_REV5_TREE.length} 个门类。点击左侧箭头逐级展开，或直接搜索。</p>
        </div>
        <label className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 sm:w-72">
          <Search size={15} className="shrink-0 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索代码或中英文名称"
            className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
            aria-label="搜索 ISIC 行业分类"
          />
        </label>
      </div>

      {q.trim() ? (
        <div className="px-2 py-2 sm:px-4">
          <div className="px-3 py-2 text-xs text-slate-500">找到 {results.length} 个匹配项{results.length === 120 ? "（仅显示前 120 条）" : ""}</div>
          {results.length === 0 ? (
            <div className="px-3 py-10 text-center text-sm text-slate-500">没有找到匹配的行业，换个关键词试试。</div>
          ) : (
            results.map(({ node, path }) => (
              <div key={node.code} className="flex items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-slate-50">
                <span className={`mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1 ring-inset ${LEVEL_META[node.level].badge}`}>{LEVEL_META[node.level].label}</span>
                <span className="mt-0.5 w-14 shrink-0 font-mono text-xs font-bold text-slate-500 sm:w-16">{node.code}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-800">{node.nameZh}</span>
                  <span className="block text-[11px] leading-4 text-slate-400">{node.nameEn}</span>
                  {node.level > 1 ? <span className="mt-0.5 block text-[11px] text-slate-400">{path}</span> : null}
                </span>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="px-1 py-2 sm:px-2">{ISIC_REV5_TREE.map((section) => renderNode(section, 0))}</div>
      )}
    </>
  );
}

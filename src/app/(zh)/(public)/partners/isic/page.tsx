// i18n-allow-file: ISIC Rev.5 行业分类树预览页（中文主站）
import type { Metadata } from "next";
import Link from "next/link";
import { ISIC_REV5_STATS } from "@/shared/data/isicRev5";
import IsicTree from "./IsicTree";

export const metadata: Metadata = {
  title: "ISIC Rev.5 国际标准行业分类",
  description: "联合国国际标准行业分类（ISIC）第5版：22 个门类、87 个行业大类、258 个中类、463 个小类的四级分类树。",
};

export default function IsicTreePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-6 lg:px-8">
      <div className="text-xs text-slate-500">
        <Link href="/partners/countries" className="hover:text-teal-700">国家代理名录</Link>
        <span className="mx-2">/</span>
        <span className="text-slate-700">行业分类标准</span>
      </div>

      <header className="rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950 px-6 py-7 text-white sm:px-8">
        <div className="text-[11px] font-semibold tracking-[0.18em] text-teal-300">联合国 · 国际标准行业分类</div>
        <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">ISIC Rev.5 行业分类</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
          International Standard Industrial Classification of All Economic Activities（第5版）· 四级树
        </p>
        <div className="mt-6 flex flex-wrap gap-x-8 gap-y-3">
          {[
            ["门类", ISIC_REV5_STATS.sections, "Section"],
            ["大类", ISIC_REV5_STATS.divisions, "Division"],
            ["中类", ISIC_REV5_STATS.groups, "Group"],
            ["小类", ISIC_REV5_STATS.classes, "Class"],
          ].map(([label, n, en]) => (
            <div key={en} className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-teal-200">{n}</span>
              <span className="text-xs font-semibold text-slate-200">{label}</span>
              <span className="text-[10px] text-slate-400">{en}</span>
            </div>
          ))}
        </div>
      </header>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <IsicTree />
      </section>

      <p className="px-1 text-[11px] leading-5 text-slate-400">
        分类结构及英文名称：联合国统计司（UNSD）ISIC Rev.5 官方结构（2026-11 更新）。
        中文名称为社区人工译名，非联合国官方中文版；正式上线前需逐条校对。
      </p>
    </div>
  );
}

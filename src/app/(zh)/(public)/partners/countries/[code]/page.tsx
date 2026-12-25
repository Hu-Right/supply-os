// i18n-allow-file: 国家代理板块详情（中文主站）
/**
 * /partners/countries/[code] — 单个国家代理板块
 *
 * 读取 demand_boards (scope_type='country')：有 active 代理则展示代理与已发布采购需求；
 * 空位则引导到子站申请。只读，不在这里做申请 / 审核。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCountryAgentDetail } from "@/lib/services/partner-agents";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  const detail = await getCountryAgentDetail(code);
  if (!detail) return { title: "国家代理板块" };
  return {
    title: detail.card.status === "active" ? `${detail.card.name} · 国家代理板块` : `${detail.card.name} · 国家代理招募`,
    description: detail.card.status === "active"
      ? `${detail.card.name}国家代理：查看该国已发布的采购需求。`
      : `${detail.card.name}的国家代理席位正在招募，欢迎申请。`,
  };
}

export default async function CountryAgentPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const detail = await getCountryAgentDetail(code);
  if (!detail) notFound();
  const { card, demands } = detail;
  const portalBase = (process.env.PARTNER_PORTAL_URL || process.env.NEXT_PUBLIC_PARTNER_PORTAL_URL || "http://localhost:3100").replace(/\/$/, "");

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      <nav className="text-xs text-slate-500">
        <Link href="/partners/countries" className="hover:text-teal-700">国家代理</Link>
        <span className="mx-2">/</span>
        <span className="text-slate-700">{card.name}</span>
      </nav>

      <section className="rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950 px-6 py-8 text-white sm:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold tracking-[0.16em] text-teal-300">国家代理板块</div>
            <h1 className="mt-2 text-3xl font-black">{card.name}</h1>
            <p className="mt-2 text-sm text-slate-300">
              {card.status === "active" ? "该国家已有国家代理，负责本国的招标信息发布。" : card.status === "pending" ? "该国家的国家代理申请正在审核中。" : card.status === "open" ? "该国正在招募国家代理。" : "该国国家代理暂未开放申请。"}
            </p>
          </div>
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white">
            {card.status === "active" ? "已入驻" : card.status === "pending" ? "审核中" : card.status === "unavailable" ? "暂未开放" : "招募中"}
          </span>
        </div>
      </section>

      {card.status === "active" ? (
        <>
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-semibold text-slate-400">国家代理</div>
            <div className="mt-2 text-lg font-bold text-slate-900">{card.agentOrg || card.agentName || "已入驻国家代理"}</div>
            <div className="mt-1 text-xs text-slate-500">
              已发布采购需求 {card.demandCount} 条{card.since ? ` · 入驻于 ${card.since}` : ""}
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-base font-bold text-slate-900">已发布的采购需求</h2>
            {demands.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
                该国家已经有国家代理，暂时还没有已发布的采购需求。
              </div>
            ) : (
              <ul className="space-y-3">
                {demands.map((d) => (
                  <li key={d.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="font-bold text-slate-900">{d.title}</h3>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">{d.category}</span>
                    </div>
                    <p className="mt-2 text-xs text-slate-500">采购方：{d.buyerName} · 截止：{d.deadline} · 更新：{d.updatedAt}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : card.status === "open" ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 px-6 py-8 text-center">
          <h2 className="text-lg font-bold text-amber-900">该国暂无国家代理</h2>
          <p className="mt-2 text-sm text-amber-800">国家代理负责{card.name}的招标信息发布。欢迎申请。</p>
          <a
            href={`${portalBase}/apply?country=${card.code}`}
            className="mt-5 inline-flex rounded-full bg-teal-700 px-6 py-2.5 text-sm font-bold text-white hover:bg-teal-800"
          >
            申请成为{card.name}代理 →
          </a>
        </section>
      ) : (
        <section className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center text-sm text-slate-500">
          {card.status === "pending" ? "该国家的代理申请正在审核中，请稍后再来。" : "该国家代理席位暂未开放申请。"}
        </section>
      )}
    </div>
  );
}

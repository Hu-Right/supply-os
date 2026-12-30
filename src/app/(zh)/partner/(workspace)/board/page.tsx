"use client";

import { Building2, Info, ShieldCheck } from "lucide-react";
import { usePortal } from "@/partner/components/portal-shell";
import { findIsicNode } from "@/partner/lib/isic";

export default function BoardPage() {
  const { me } = usePortal();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>板块资料</h1>
          <p className="sub">当前账号获授权发布的板块范围。</p>
        </div>
      </div>

      <div className="board-grid">
        <div className="side-stack" style={{ gap: 16 }}>
          {me.boards.map((b) => (
            <section className="card pad" key={b.id}>
              <div className="board-hero">
                <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 58, height: 41, borderRadius: 8, background: "var(--teal-50)", color: "var(--teal-700)", fontWeight: 800, fontSize: 16, letterSpacing: ".04em" }}>
                  {b.countryCode}
                </span>
                <div>
                  <h2>{b.name}</h2>
                  <p>{b.countryName} · {b.industryCode ? findIsicNode(b.industryCode)?.nameZh || "行业代理" : "国家代理"}</p>
                </div>
              </div>
              <dl>
                <div className="board-row"><dt>国家</dt><dd>{b.countryName}</dd></div>
                <div className="board-row"><dt>代理范围</dt><dd>国家行业代理</dd></div>
                <div className="board-row"><dt>行业（ISIC Rev.5）</dt><dd>{b.industryCode ? `${b.industryCode} · ${findIsicNode(b.industryCode)?.nameZh || ""}` : "—"}</dd></div>
              </dl>
            </section>
          ))}
        </div>

        <aside className="side-stack">
          <section className="card side-card">
            <h3><ShieldCheck size={16} /> 发布范围</h3>
            <p className="small muted" style={{ marginTop: 8 }}>
              您可以在已授权的板块里查看和发布需求。如需增加板块或变更授权，请联系云境合作伙伴经理。
            </p>
          </section>

          <section className="card side-card">
            <h3><Info size={16} /> 板块是怎么来的</h3>
            <p className="small muted" style={{ marginTop: 8 }}>
              板块由入驻方认领，经平台审核通过后生效。展示均带有「入驻方发布 · 平台未核验」标识。
            </p>
            <div className="label-demo">
              <span className="tag-soft">入驻方发布</span>
              <span className="tag-amber">平台未核验</span>
            </div>
          </section>

          <section className="card side-card">
            <h3><Building2 size={16} /> 当前账号</h3>
            <p className="small muted" style={{ marginTop: 8 }}>
              {me.account.name} · {me.account.org}
            </p>
            <div className="side-note">{me.account.email}</div>
          </section>
        </aside>
      </div>
    </>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Building2, ClipboardList, Info, Plus } from "lucide-react";
import { usePortal } from "@/partner/components/portal-shell";
import { LoadingBlock } from "@/partner/components/loading";
import { apiFetch } from "@/partner/lib/api-client";
import { fmtDate } from "@/partner/lib/format";
import { findIsicNode } from "@/partner/lib/isic";
import type { BoardApplication } from "@/partner/lib/types";

function statusView(s: string): { label: string; cls: string } {
  if (s === "pending_review") return { label: "待审核", cls: "pill-under_review" };
  if (s === "active") return { label: "已通过", cls: "pill-published" };
  if (s === "rejected") return { label: "已退回", cls: "pill-need_info" };
  return { label: "已停用", cls: "pill-draft" };
}

export default function MyApplicationsPage() {
  const { me } = usePortal();
  const [items, setItems] = useState<BoardApplication[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch<{ items: BoardApplication[] }>("/api/partner/board-applications")
      .then((d) => setItems(d.items))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "加载失败"));
  }, []);

  if (error) {
    return (
      <div className="empty-state">
        <div className="empty-ic"><Info size={24} /></div>
        <h3>无法查看申请</h3>
        <p>{error}</p>
      </div>
    );
  }
  if (!items) return <LoadingBlock label="加载我的申请…" />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>我的申请</h1>
          <p className="sub">查看国家行业代理申请的审核进度。</p>
        </div>
        <div className="page-head-actions">
          <Link href="/partner/apply" className="btn btn-primary"><Plus size={16} /> 申请国家代理</Link>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="empty-state card">
          <div className="empty-ic"><ClipboardList size={24} /></div>
          <h3>还没有提交过板块申请</h3>
          <p>选择一个国家，申请成为该国代理，提交后由平台审核。</p>
          <div style={{ marginTop: 16 }}>
            <Link href="/partner/apply" className="btn btn-primary"><Plus size={16} /> 申请国家代理</Link>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {items.map((a) => {
            const s = statusView(a.status);
            const industry = findIsicNode(a.industryCode);
            return (
              <section className="card pad" key={a.id}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <h2 style={{ margin: 0, fontSize: 19 }}>{a.name}</h2>
                      <span className={"pill " + s.cls}><span className="dot" />{s.label}</span>
                    </div>
                    <div className="small muted" style={{ marginTop: 8 }}>
                      {industry ? `ISIC ${industry.code} · ${industry.nameZh}` : "国家行业代理"} · 提交于 {fmtDate(a.submittedAt)}
                      {a.updatedAt !== a.submittedAt ? ` · 更新于 ${fmtDate(a.updatedAt)}` : ""}
                    </div>
                  </div>
                  {a.status === "active" ? (
                    <Link href="/partner/needs" className="btn btn-secondary">去管理采购需求 <ArrowRight size={15} /></Link>
                  ) : a.status === "rejected" ? (
                    <Link href="/partner/apply" className="btn btn-secondary">重新申请 <ArrowRight size={15} /></Link>
                  ) : null}
                </div>

                {a.status === "rejected" ? (
                  <div style={{ marginTop: 14, padding: "12px 14px", borderRadius: 10, background: "var(--amber-bg, #fffbeb)", color: "#92400e", fontSize: 13, lineHeight: 1.7 }}>
                    <strong>退回原因：</strong>{a.reviewNote || "请修改后重新提交。"}
                  </div>
                ) : null}

                {a.status === "pending_review" ? (
                  <div className="small muted" style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 8 }}>
                    <Building2 size={15} /> 申请已提交，平台审核通过后会在这里变为「已通过」，并开放内容发布。
                  </div>
                ) : null}
                {a.status === "active" ? (
                  <div className="small muted" style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 8 }}>
                    <ArrowRight size={15} /> 已获得该板块发布权限{me.capabilities.includes("publish") ? "，可以在侧边栏「内容发布」里发布需求。" : "。"}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

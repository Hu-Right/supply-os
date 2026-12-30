"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { StatusPill } from "@/partner/components/status-pill";
import { usePortal } from "@/partner/components/portal-shell";
import { LoadingBlock } from "@/partner/components/loading";
import { apiFetch } from "@/partner/lib/api-client";
import { fmtDate } from "@/partner/lib/format";
import type { ChannelSummary, DemandSummary } from "@/partner/lib/types";

interface NeedsResponse {
  items: DemandSummary[];
}

export default function OverviewPage() {
  const { me } = usePortal();
  const [demands, setDemands] = useState<DemandSummary[] | null>(null);
  const [channel, setChannel] = useState<ChannelSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiFetch<NeedsResponse>("/api/partner/needs")
      .then((r) => { if (!cancelled) setDemands(r.items); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "加载失败"); });

    if (me.capabilities.includes("channel")) {
      apiFetch<ChannelSummary>("/api/partner/channel/summary")
        .then((s) => { if (!cancelled) setChannel(s); })
        .catch(() => { /* overview can still render the publish side */ });
    }
    return () => { cancelled = true; };
  }, [me.capabilities]);

  if (error) {
    return (
      <div className="empty-state">
        <div className="empty-ic"><AlertCircle size={24} /></div>
        <h3>加载失败</h3>
        <p>{error}</p>
      </div>
    );
  }

  if (!demands) return <LoadingBlock label="加载概览…" />;

  const board = me.boards[0];
  const counts = {
    published: demands.filter((d) => d.status === "published").length,
    under_review: demands.filter((d) => d.status === "under_review").length,
    need_info: demands.filter((d) => d.status === "need_info").length,
    draft: demands.filter((d) => d.status === "draft").length,
  };
  const stats = [
    { key: "published", label: "已发布", n: counts.published, tone: "teal", icon: CheckCircle2, foot: "已在云境上线" },
    { key: "under_review", label: "审核中", n: counts.under_review, tone: "blue", icon: Clock, foot: "等待审核" },
    { key: "need_info", label: "需修改", n: counts.need_info, tone: "amber", icon: AlertCircle, foot: "待您更新" },
    { key: "draft", label: "草稿", n: counts.draft, tone: "slate", icon: FileText, foot: "尚未提交" },
  ];
  const recent = demands.slice(0, 4);
  const firstName = (me.account.name || "朋友").split(" ")[0];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>欢迎回来，{firstName}</h1>
          <p className="sub">这是您在{board?.countryName || "所负责市场"}的采购需求动态。</p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn-primary" href="/partner/needs/new">
            <Plus size={16} /> 发布需求
          </Link>
        </div>
      </div>

      <section className="overview-hero">
        <div>
          <div className="hero-eyebrow">我的板块</div>
          <div className="hero-title">{board?.name}</div>
          <div className="hero-sub">当前账号持有该板块的发布授权。您发布，云境审核并分发。</div>
        </div>
        <div className="hero-flags">
          <span className="hero-badge"><i />板块运营中</span>
          <svg className="flag hero-flag" width="74" height="52" viewBox="0 0 60 42" aria-label="巴西">
            <rect width="60" height="42" fill="#009C3B" />
            <path d="M30 4 55 21 30 38 5 21Z" fill="#FFDF00" />
            <circle cx="30" cy="21" r="8.5" fill="#002776" />
            <path d="M21.6 19.5c5.6 2.8 11.3 2.8 16.8 0" stroke="#fff" strokeWidth="1.6" fill="none" />
          </svg>
        </div>
      </section>

      <div className="stats-grid">
        {stats.map((s) => (
          <div className="stat" key={s.key}>
            <div className="stat-top">
              <span className={"stat-ic " + s.tone}><s.icon size={17} /></span>
              <span className="stat-label">{s.label}</span>
            </div>
            <div className="stat-num">{s.n}</div>
            <div className="stat-foot"><span>{s.foot}</span><ArrowRight size={15} /></div>
          </div>
        ))}
      </div>

      <div className="overview-grid">
        <section className="card recent-card">
          <div className="card-head">
            <div>
              <h2>最近采购需求</h2>
              <p>您最新的提交及审核状态。</p>
            </div>
            <Link className="link" href="/partner/needs">查看全部 →</Link>
          </div>
          {recent.map((d) => (
            <Link className="recent-row" href={`/partner/needs/${d.id}`} key={d.id}>
              <div className="recent-main">
                <div className="recent-title">{d.title}</div>
                <div className="recent-meta">
                  <span>{d.ref}</span>
                  <span className="dotsep">·</span>
                  <span>{d.category}</span>
                </div>
              </div>
              <div className="recent-side">
                <StatusPill status={d.displayStatus} />
                <span className="recent-when">更新于 {fmtDate(d.updatedAt)}</span>
              </div>
            </Link>
          ))}
        </section>

        <aside className="side-stack">
          {me.capabilities.includes("channel") && channel ? (
            <section className="card side-card channel-glance">
              <h3><Sparkles size={16} /> 我的渠道</h3>
              <p className="small muted" style={{ marginTop: 8 }}>通过您的邀请码注册的用户。</p>
              <div className="glance-grid">
                <div className="glance-cell">
                  <span className="glance-num">{channel.stats.total}</span>
                  <span className="glance-label">累计注册</span>
                </div>
                <div className="glance-cell">
                  <span className="glance-num">{channel.stats.month}</span>
                  <span className="glance-label">本月新增</span>
                </div>
              </div>
              <Link className="glance-link" href="/partner/channel">查看我的渠道 <ArrowRight size={14} /></Link>
            </section>
          ) : null}

          <section className="card side-card">
            <h3><Sparkles size={16} /> 审核要点</h3>
            <ul className="tip-list">
              <li><CheckCircle2 size={14} /><span>附上官方公告链接，或上传来源文件。</span></li>
              <li><CheckCircle2 size={14} /><span>写明数量、服务范围和交付地点。</span></li>
              <li><CheckCircle2 size={14} /><span>给供应商留出合理的响应截止时间。</span></li>
            </ul>
            <div className="side-note">
              大多数需求会在 <strong style={{ color: "var(--ink-2)" }}>1 个工作日</strong>内审核完毕。
            </div>
          </section>

          <section className="card side-card">
            <h3><ShieldCheck size={16} /> 发布标识</h3>
            <p className="small muted" style={{ marginTop: 8 }}>
              已发布的需求会带有醒目的第三方发布方标识，让供应商清楚信息来源。
            </p>
            <div className="label-demo">
              <span className="tag-soft">入驻方发布</span>
              <span className="tag-amber">平台未核验</span>
            </div>
            <div className="side-note">审核通过后，内容将在云境主站展示并分发给供应商。</div>
          </section>
        </aside>
      </div>
    </>
  );
}

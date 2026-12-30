"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  Link2,
  ShieldCheck,
  Users,
} from "lucide-react";
import { LoadingBlock } from "@/partner/components/loading";
import { useToast } from "@/partner/components/toast";
import { apiFetch } from "@/partner/lib/api-client";
import { copyToClipboard } from "@/partner/lib/clipboard";
import { fmtDate } from "@/partner/lib/format";
import type { ChannelSummary } from "@/partner/lib/types";

export default function ChannelPage() {
  const [summary, setSummary] = useState<ChannelSummary | null>(null);
  const [error, setError] = useState("");
  const toast = useToast();

  useEffect(() => {
    let cancelled = false;
    apiFetch<ChannelSummary>("/api/partner/channel/summary")
      .then((s) => { if (!cancelled) setSummary(s); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "加载失败"); });
    return () => { cancelled = true; };
  }, []);

  async function copy(text: string, message: string) {
    const ok = await copyToClipboard(text);
    toast(ok ? message : "复制失败，请手动复制。", ok ? "ok" : "error");
  }

  if (error) {
    return (
      <div className="empty-state">
        <div className="empty-ic"><Info size={24} /></div>
        <h3>无法查看渠道数据</h3>
        <p>{error}</p>
      </div>
    );
  }
  if (!summary) return <LoadingBlock label="加载我的渠道…" />;

  const s = summary.stats;
  const maxCount = Math.max(1, ...summary.trend.map((b) => b.count));
  const stats = [
    { label: "累计注册人数", n: s.total, tone: "teal", icon: Users, foot: "已加入的伙伴" },
    { label: "本月新增", n: s.month, tone: "blue", icon: Calendar, foot: "本月新注册" },
    { label: "近 7 天新增", n: s.week, tone: "amber", icon: Clock, foot: "最近 7 天" },
    { label: "企业用户", n: s.enterprise, tone: "slate", icon: ShieldCheck, foot: `个人用户 ${s.personal} 人` },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>我的渠道</h1>
          <p className="sub">通过您的专属邀请码注册的伙伴，都在这里。</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void copy(summary.link, "邀请链接已复制。")}>
            <Copy size={15} /> 复制邀请链接
          </button>
        </div>
      </div>

      <section className="overview-hero channel-hero">
        <div>
          <div className="hero-eyebrow">渠道商</div>
          <div className="hero-title">邀请伙伴加入云境</div>
          <div className="hero-sub">分享您的专属邀请码或邀请链接，对方完成注册后会自动记在您的名下。</div>
        </div>
        <div className="channel-code-box">
          <div className="channel-code-label">我的邀请码</div>
          <div className="channel-code-row">
            <span className="channel-code">{summary.code}</span>
            <button
              type="button"
              className="channel-copy"
              onClick={() => void copy(summary.code, "邀请码已复制：" + summary.code)}
              aria-label="复制邀请码"
            >
              <Copy size={16} />
            </button>
          </div>
        </div>
      </section>

      <div className="stats-grid">
        {stats.map((st) => (
          <div className="stat" key={st.label}>
            <div className="stat-top">
              <span className={"stat-ic " + st.tone}><st.icon size={17} /></span>
              <span className="stat-label">{st.label}</span>
            </div>
            <div className="stat-num">{st.n}</div>
            <div className="stat-foot"><span>{st.foot}</span><ArrowRight size={15} /></div>
          </div>
        ))}
      </div>

      <div className="channel-grid">
        <div className="channel-main">
          <section className="card pad trend-card">
            <div className="card-head" style={{ marginBottom: 0 }}>
              <div>
                <h2>近 8 周新增注册</h2>
                <p>每周通过您的邀请码完成注册的人数。</p>
              </div>
            </div>
            <div className="trend">
              {summary.trend.map((b) => {
                const h = b.count > 0 ? Math.max(8, Math.round((b.count / maxCount) * 100)) : 2;
                return (
                  <div className="trend-col" key={b.label + b.start} title={`${b.start} 至 ${b.end}：${b.count} 人`}>
                    <span className="trend-count">{b.count}</span>
                    <div className="trend-track"><div className="trend-bar" style={{ height: h + "%" }} /></div>
                    <span className="trend-label">{b.label}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card recent-card">
            <div className="card-head">
              <div>
                <h2>最近注册用户</h2>
                <p>通过您的邀请码或邀请链接完成注册的用户。</p>
              </div>
              <Link className="link" href="/partner/channel/users">查看全部 {s.total} 人 →</Link>
            </div>
            {summary.recent.map((r) => (
              <div className="recent-row reg-recent" key={r.id}>
                <span className="avatar avatar-soft">{r.name.slice(0, 1)}</span>
                <div className="recent-main">
                  <div className="recent-title">{r.name}</div>
                  <div className="recent-meta">
                    {r.accountType === "enterprise" ? "企业用户" : "个人用户"}
                    <span className="dotsep">·</span>
                    {r.phone}
                  </div>
                </div>
                <div className="recent-side">
                  <span className="recent-when">{fmtDate(r.registeredAt)}</span>
                </div>
              </div>
            ))}
          </section>
        </div>

        <aside className="side-stack">
          <section className="card side-card">
            <h3><Link2 size={16} /> 我的邀请链接</h3>
            <div className="invite-link-box">{summary.link}</div>
            <button type="button" className="btn btn-primary btn-block" onClick={() => void copy(summary.link, "邀请链接已复制。")}>
              复制邀请链接
            </button>
            <div className="side-note">
              也可以直接把邀请码 <b style={{ color: "var(--ink-2)" }}>{summary.code}</b> 发给对方，在注册页填写同样有效。
            </div>
          </section>

          <section className="card side-card">
            <h3><Users size={16} /> 邀请小贴士</h3>
            <ul className="tip-list">
              <li><CheckCircle2 size={14} /><span>把邀请链接或邀请码发给伙伴，对方完成注册后会自动出现在这里。</span></li>
              <li><CheckCircle2 size={14} /><span>在「注册用户」里可以按时间、用户类型筛选，也可以按姓名或手机号搜索。</span></li>
              <li><CheckCircle2 size={14} /><span>想查看全部伙伴，点击「查看全部」或左侧「注册用户」。</span></li>
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}

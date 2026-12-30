"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Copy, Search, Users } from "lucide-react";
import { LoadingBlock } from "@/partner/components/loading";
import { useToast } from "@/partner/components/toast";
import { apiFetch } from "@/partner/lib/api-client";
import { copyToClipboard } from "@/partner/lib/clipboard";
import { fmtDate } from "@/partner/lib/format";
import type {
  ChannelRegistrationsResponse,
  ChannelSummary,
  RegistrationFilter,
} from "@/partner/lib/types";

const TABS: { key: RegistrationFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "month", label: "本月" },
  { key: "week", label: "近 7 天" },
  { key: "personal", label: "个人用户" },
  { key: "enterprise", label: "企业用户" },
];

export default function ChannelUsersPage() {
  const toast = useToast();
  const [summary, setSummary] = useState<ChannelSummary | null>(null);
  const [resp, setResp] = useState<ChannelRegistrationsResponse | null>(null);
  const [filter, setFilter] = useState<RegistrationFilter>("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiFetch<ChannelSummary>("/api/partner/channel/summary")
      .then((s) => { if (!cancelled) setSummary(s); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "加载失败"); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      apiFetch<ChannelRegistrationsResponse>(
        `/api/partner/channel/registrations?filter=${filter}&q=${encodeURIComponent(search.trim())}`
      )
        .then((r) => { if (!cancelled) { setResp(r); setError(""); } })
        .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "加载失败"); });
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [filter, search]);

  const counts = useMemo<Record<RegistrationFilter, number>>(() => {
    const s = summary?.stats;
    return {
      all: s?.total ?? 0,
      month: s?.month ?? 0,
      week: s?.week ?? 0,
      personal: s?.personal ?? 0,
      enterprise: s?.enterprise ?? 0,
    };
  }, [summary]);

  if (error) {
    return (
      <div className="empty-state">
        <div className="empty-ic"><AlertCircle size={24} /></div>
        <h3>无法查看注册用户</h3>
        <p>{error}</p>
      </div>
    );
  }
  if (!summary) return <LoadingBlock label="加载注册用户…" />;

  const items = resp?.items || [];
  const q = search.trim();

  async function copyLink() {
    const ok = await copyToClipboard(summary!.link);
    toast(ok ? "邀请链接已复制。" : "复制失败，请手动复制。", ok ? "ok" : "error");
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>注册用户</h1>
          <p className="sub">通过您的邀请码完成注册的用户，共 {summary.stats.total} 人。</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void copyLink()}>
            <Copy size={15} /> 复制邀请链接
          </button>
        </div>
      </div>

      <div className="card toolbar">
        <div className="tabs" role="tablist" aria-label="筛选注册用户">
          {TABS.map((t) => (
            <button
              type="button"
              key={t.key}
              role="tab"
              aria-selected={filter === t.key}
              className={"tab" + (filter === t.key ? " active" : "")}
              onClick={() => setFilter(t.key)}
            >
              {t.label} <span className="cnt">{counts[t.key]}</span>
            </button>
          ))}
        </div>
        <div className="search-box">
          <Search size={16} className="ic" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索姓名或手机号"
            aria-label="搜索注册用户"
          />
        </div>
      </div>

      <div className="card reg-card">
        {!resp ? (
          <LoadingBlock label="加载注册用户…" />
        ) : items.length === 0 ? (
          <div className="empty-state">
            <div className="empty-ic">{q ? <Search size={24} /> : <Users size={24} />}</div>
            <h3>{q ? `没有找到“${q}”相关的用户` : "这个筛选下还没有注册用户"}</h3>
            <p>{q ? "换个关键词，或清空搜索试试。" : "把邀请链接分享给伙伴，对方注册成功后就会出现在这里。"}</p>
            {q ? (
              <div style={{ marginTop: 16 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setSearch("")}>清空搜索</button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            <div className="reg-header">
              <div>用户</div>
              <div className="reg-col-phone">手机号</div>
              <div>类型</div>
              <div>注册时间</div>
            </div>
            {items.map((r) => {
              const isEnt = r.accountType === "enterprise";
              return (
                <div className="reg-row" key={r.id}>
                  <div className="reg-user">
                    <span className="avatar avatar-soft">{r.name.slice(0, 1)}</span>
                    <div className="reg-user-main">
                      <div className="reg-name">{r.name}</div>
                      <div className="reg-company">{isEnt ? "企业用户" : "个人用户"}</div>
                    </div>
                  </div>
                  <div className="reg-phone reg-col-phone"><span className="reg-mlabel">手机号 </span>{r.phone}</div>
                  <div className="reg-type"><span className={"tag-soft" + (isEnt ? "" : " tag-gray")}>{isEnt ? "企业" : "个人"}</span></div>
                  <div className="reg-date"><span className="reg-mlabel">注册时间 </span>{fmtDate(r.registeredAt)}</div>
                </div>
              );
            })}
          </>
        )}
      </div>

    </>
  );
}

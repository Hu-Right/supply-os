"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ChevronRight, FileText, Plus, Search } from "lucide-react";
import { StatusPill } from "@/partner/components/status-pill";
import { LoadingBlock } from "@/partner/components/loading";
import { apiFetch } from "@/partner/lib/api-client";
import { daysLabel, fmtDate } from "@/partner/lib/format";
import type { DemandFilter, DemandStatus, DemandSummary } from "@/partner/lib/types";

const TABS: { key: DemandFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "draft", label: "草稿" },
  { key: "under_review", label: "审核中" },
  { key: "need_info", label: "需修改" },
  { key: "approved", label: "待发布" },
  { key: "published", label: "已发布" },
];

export default function NeedsPage() {
  const [demands, setDemands] = useState<DemandSummary[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<DemandFilter>("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ items: DemandSummary[] }>("/api/partner/needs")
      .then((r) => { if (!cancelled) setDemands(r.items); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "加载失败"); });
    return () => { cancelled = true; };
  }, []);

  const counts = useMemo(() => {
    const arr = demands || [];
    const by = (s: DemandStatus) => arr.filter((d) => d.status === s).length;
    return { all: arr.length, draft: by("draft"), under_review: by("under_review"), need_info: by("need_info"), approved: by("approved"), published: by("published"), closed: by("closed") };
  }, [demands]);

  if (error) {
    return (
      <div className="empty-state">
        <div className="empty-ic"><AlertCircle size={24} /></div>
        <h3>加载失败</h3>
        <p>{error}</p>
      </div>
    );
  }
  if (!demands) return <LoadingBlock label="加载采购需求…" />;

  const q = search.trim().toLowerCase();
  const list = demands.filter((d) => {
    if (filter !== "all" && d.status !== filter) return false;
    if (!q) return true;
    return [d.title, d.buyerName, d.ref, d.category].join(" ").toLowerCase().includes(q);
  });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>采购需求</h1>
          <p className="sub">您在授权板块内发布或提交审核的全部采购需求。</p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn-primary" href="/partner/needs/new"><Plus size={16} /> 发布需求</Link>
        </div>
      </div>

      <div className="card toolbar">
        <div className="tabs" role="tablist" aria-label="筛选采购需求">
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
            placeholder="搜索标题、采购机构或编号"
            aria-label="搜索采购需求"
          />
        </div>
      </div>

      <div className="card needs-card">
        {list.length === 0 ? (
          <div className="empty-state">
            <div className="empty-ic">{q ? <Search size={24} /> : <FileText size={24} />}</div>
            <h3>{q ? `没有找到“${search.trim()}”相关的需求` : "这里还没有采购需求"}</h3>
            <p>{q ? "换个关键词，或清空搜索试试。" : "提交采购需求后，会出现在这里。"}</p>
            <div style={{ marginTop: 16 }}>
              <Link className="btn btn-primary" href="/partner/needs/new"><Plus size={16} /> 发布需求</Link>
            </div>
          </div>
        ) : (
          <>
            <div className="needs-header">
              <div>采购需求</div>
              <div>采购机构</div>
              <div>截止时间</div>
              <div>状态</div>
              <div className="col-updated">更新时间</div>
              <div />
            </div>
            {list.map((d) => (
              <Link className="need-row" href={`/partner/needs/${d.id}`} key={d.id}>
                <div className="need-main">
                  <div className="need-title">{d.title}</div>
                  <div className="need-sub">
                    <span className="ref">{d.ref}</span>
                    <span>·</span>
                    <span>{d.category}</span>
                    {d.boardName ? (<><span>·</span><span>{d.boardName}</span></>) : null}
                  </div>
                </div>
                <div className="need-buyer">{d.buyerName || "—"}</div>
                <div className="need-date">
                  {fmtDate(d.deadline)}
                  <small>{daysLabel(d.deadline)}</small>
                </div>
                <div><StatusPill status={d.displayStatus} /></div>
                <div className="need-updated">{fmtDate(d.updatedAt)}</div>
                <div className="chev"><ChevronRight size={16} /></div>
              </Link>
            ))}
          </>
        )}
      </div>
    </>
  );
}

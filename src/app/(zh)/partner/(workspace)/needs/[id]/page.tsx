"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Info,
  Link2,
  PencilLine,
  X,
} from "lucide-react";
import { StatusPill } from "@/partner/components/status-pill";
import { usePortal } from "@/partner/components/portal-shell";
import { LoadingBlock } from "@/partner/components/loading";
import { apiFetch } from "@/partner/lib/api-client";
import { daysLabel, displayValue, fmtDate, prettyUrl } from "@/partner/lib/format";
import type { DemandDetail } from "@/partner/lib/types";

export default function NeedDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const { me } = usePortal();
  const [detail, setDetail] = useState<DemandDetail | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [extending, setExtending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [addendumOpen, setAddendumOpen] = useState(false);
  const [addendumType, setAddendumType] = useState<"clarification" | "correction">("clarification");
  const [addendumTitle, setAddendumTitle] = useState("");
  const [addendumBody, setAddendumBody] = useState("");
  const [addendumAttested, setAddendumAttested] = useState(false);
  const [addendumBusy, setAddendumBusy] = useState(false);
  const [answeringId, setAnsweringId] = useState<number | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setDetail(null);
    setError("");
    apiFetch<DemandDetail>(`/api/partner/needs/${id}`)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "加载失败"); });
    return () => { cancelled = true; };
  }, [id]);

  useEffect(() => {
    if (!preview) return;
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setPreview(false); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview]);

  const withdraw = async () => {
    if (!detail) return;
    const reason = window.prompt("请填写撤回原因（至少 4 个字，将留档）", "");
    if (reason === null) return;
    if (reason.trim().length < 4) {
      setActionError("撤回必须填写不少于 4 个字的原因");
      return;
    }
    setWithdrawing(true);
    setActionError("");
    try {
      await apiFetch(`/api/partner/procurement/projects/${detail.id}/withdraw`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const next = await apiFetch<DemandDetail>(`/api/partner/needs/${id}`);
      setDetail(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "撤回失败，请稍后重试");
    } finally {
      setWithdrawing(false);
    }
  };

  const confirmPublish = async () => {
    if (!detail) return;
    if (!window.confirm("确认发布这条采购需求？确认后将进入主站公告并向供应商开放报价。")) return;
    setConfirming(true);
    setActionError("");
    setActionNotice("");
    try {
      await apiFetch(`/api/partner/procurement/projects/${detail.id}/confirm-publish`, { method: "POST" });
      const next = await apiFetch<DemandDetail>(`/api/partner/needs/${id}`);
      setDetail(next);
      setActionNotice("已确认发布，公告已进入主站。");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "确认发布失败，请稍后重试");
    } finally {
      setConfirming(false);
    }
  };

  const extend = async () => {
    if (!detail) return;
    const input = window.prompt("请输入新的报价截止日期（YYYY-MM-DD）", "");
    if (input === null) return;
    const date = input.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setActionError("请输入 YYYY-MM-DD 格式的日期");
      return;
    }
    const deadlineAt = Math.floor(new Date(`${date}T23:59:59+08:00`).getTime() / 1000);
    if (!Number.isFinite(deadlineAt)) {
      setActionError("报价截止日期不合法");
      return;
    }
    const reason = window.prompt("请填写延长截止时间的原因（至少 4 个字，将留档）", "");
    if (reason === null) return;
    if (reason.trim().length < 4) {
      setActionError("延长截止时间必须填写不少于 4 个字的原因");
      return;
    }
    setExtending(true);
    setActionError("");
    try {
      await apiFetch(`/api/partner/procurement/projects/${detail.id}/extend-deadline`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deadlineAt, reason: reason.trim() }),
      });
      const next = await apiFetch<DemandDetail>(`/api/partner/needs/${id}`);
      setDetail(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "延长截止时间失败，请稍后重试");
    } finally {
      setExtending(false);
    }
  };

  const submitAddendum = async () => {
    if (!detail) return;
    const title = addendumTitle.trim();
    const body = addendumBody.trim();
    if (title.length < 2 || title.length > 120 || body.length < 4 || body.length > 4000 || !addendumAttested) {
      setActionError("请填写 2–120 字的标题、4–4000 字的正文，并确认不改变采购范围、供应商资格和评标办法");
      return;
    }
    setAddendumBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      const result = await apiFetch<{ noticeVersion: number }>(
        `/api/partner/procurement/projects/${detail.id}/addenda`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title,
            body,
            changeType: addendumType,
            nonSubstantiveAttestation: true,
          }),
        },
      );
      setAddendumOpen(false);
      setAddendumTitle("");
      setAddendumBody("");
      setAddendumAttested(false);
      setActionNotice(`补遗已发布，公告版本 v${result.noticeVersion}`);
      const next = await apiFetch<DemandDetail>(`/api/partner/needs/${id}`);
      setDetail(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "补遗发布失败，请稍后重试");
    } finally {
      setAddendumBusy(false);
    }
  };

  const answerQuestion = async (questionId: number) => {
    const answer = window.prompt("请填写公开答复（4–2000 个字）", "");
    if (answer === null) return;
    if (answer.trim().length < 4) {
      setActionError("答复需填写 4–2000 个字");
      return;
    }
    if (!window.confirm("我确认本答复不改变采购范围、供应商资格、评标办法或合同实质条款")) return;
    setAnsweringId(questionId);
    setActionError("");
    setActionNotice("");
    try {
      await apiFetch(`/api/partner/procurement/questions/${questionId}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          answer: answer.trim(),
          nonSubstantiveAttestation: true,
        }),
      });
      setActionNotice("答复已发布，供应商可在主站公开答疑区查看");
      const next = await apiFetch<DemandDetail>(`/api/partner/needs/${id}`);
      setDetail(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "答复发布失败，请稍后重试");
    } finally {
      setAnsweringId(null);
    }
  };

  if (error) {
    return (
      <div className="empty-state">
        <div className="empty-ic"><FileText size={24} /></div>
        <h3>无法打开这条采购需求</h3>
        <p>{error}</p>
        <div style={{ marginTop: 16 }}>
          <Link className="btn btn-primary" href="/partner/needs">返回采购需求</Link>
        </div>
      </div>
    );
  }
  if (!detail) return <LoadingBlock label="加载需求详情…" />;

  const d = detail;
  const board = me.boards.find((b) => b.id === d.boardId);
  const editable = d.status === "draft" || d.status === "need_info";
  const canWithdraw = ["submitted", "under_review", "need_info", "approved", "published"].includes(d.status);
  const editHref = editable
    ? `/partner/needs/new?edit=${d.id}&board=${encodeURIComponent(d.boardId)}`
    : "";

  let callout = null;
  if (d.duplicateOf) {
    callout = (
      <div className="callout callout-amber">
        <Link2 size={18} className="callout-ic" />
        <div>
          <div className="callout-t">已识别重复需求</div>
          <div className="callout-d">
            同一采购主体、同一主品目、同一报价截止时间的需求已存在，本需求已关联到
            {d.duplicateOf.ref || `#${d.duplicateOf.id}`}，不会重复提交或发布。
            如需提交本需求，请修改主品目或报价截止时间后重新提交；若已有需求撤回、关闭或被退回，也可重新提交。
          </div>
        </div>
      </div>
    );
  } else if (d.status === "draft") {
    callout = (
      <div className="callout callout-slate">
        <FileText size={18} className="callout-ic" />
        <div>
          <div className="callout-t">草稿 — 尚未提交</div>
          <div className="callout-d">只有能看到此板块的发布账号能看到此内容。可继续编辑并提交审核。</div>
        </div>
      </div>
    );
  } else if (d.status === "under_review") {
    callout = (
      <div className="callout callout-blue">
        <Clock size={18} className="callout-ic" />
        <div>
          <div className="callout-t">已提交 — 审核中</div>
          <div className="callout-d">云境合作伙伴审核团队正在审核该需求。大多数需求会在 1 个工作日内完成审核。</div>
        </div>
      </div>
    );
  } else if (d.status === "need_info") {
    callout = (
      <div className="callout callout-amber">
        <AlertCircle size={18} className="callout-ic" />
        <div>
          <div className="callout-t">云境要求修改</div>
          <div className="callout-d">{d.reviewNote || "请查看审核团队的意见并重新提交。"}</div>
        </div>
      </div>
    );
  } else if (d.displayStatus === "withdrawn") {
    callout = (
      <div className="callout callout-slate">
        <Info size={18} className="callout-ic" />
        <div>
          <div className="callout-t">需求已撤回</div>
          <div className="callout-d">该需求已撤回，不再接受供应商报价。</div>
        </div>
      </div>
    );
  } else if (d.displayStatus === "expired") {
    callout = (
      <div className="callout callout-slate">
        <Info size={18} className="callout-ic" />
        <div>
          <div className="callout-t">报价已到期</div>
          <div className="callout-d">该需求的报价截止时间已到，不再接受新的报价。</div>
        </div>
      </div>
    );
  } else if (d.status === "approved") {
    callout = (
      <div className="callout callout-teal">
        <CheckCircle2 size={18} className="callout-ic" />
        <div>
          <div className="callout-t">审核通过 — 待确认发布</div>
          <div className="callout-d">云境审核团队已通过，确认发布后才会在主站公告页公开并向供应商开放报价。</div>
        </div>
      </div>
    );
  } else if (d.status === "published") {
    callout = (
      <div className="callout callout-teal">
        <CheckCircle2 size={18} className="callout-ic" />
        <div>
          <div className="callout-t">已在云境发布</div>
          <div className="callout-d">该需求已在采购需求广场上线并对供应商可见，同时带有第三方发布方标识。</div>
        </div>
      </div>
    );
  } else if (d.status === "closed") {
    callout = (
      <div className="callout callout-slate">
        <Info size={18} className="callout-ic" />
        <div>
          <div className="callout-t">已关闭</div>
          <div className="callout-d">该需求已不再对供应商可见。</div>
        </div>
      </div>
    );
  }

  return (
    <>
      <Link className="back-link" href="/partner/needs"><ArrowLeft size={15} /> 全部采购需求</Link>
      <div className="detail-top">
        <span className="ref">{d.ref}</span>
        <span className="dotsep muted">·</span>
        <span className="small muted">{d.category}</span>
        {board ? (<><span className="dotsep muted">·</span><span className="small muted">{board.name}</span></>) : null}
        <StatusPill status={d.displayStatus} />
      </div>
      <div className="detail-head">
        <div>
          <h1>{d.title}</h1>
          <div className="detail-sub">
            <span>{d.buyerName || "未填写采购机构"}</span>
            <span className="dotsep">·</span>
            <span>{board?.countryName || "巴西"}</span>
          </div>
        </div>
        <div className="detail-head-actions">
          {d.status === "approved" ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={confirming}
              onClick={() => void confirmPublish()}
            >
              <CheckCircle2 size={15} /> {confirming ? "发布中…" : "确认发布"}
            </button>
          ) : null}
          {editable ? (
            <Link className="btn btn-primary" href={editHref}>
              <PencilLine size={15} /> {d.status === "draft" ? "继续填写" : "修改并重新提交"}
            </Link>
          ) : null}
          {d.status === "published" ? (
            <button type="button" className="btn btn-secondary" onClick={() => setPreview(true)}>
              <Eye size={15} /> 查看主站页面
            </button>
          ) : null}
          {canWithdraw ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={withdrawing}
              onClick={() => void withdraw()}
            >
              <X size={15} /> {withdrawing ? "撤回中…" : "撤回需求"}
            </button>
          ) : null}
          {d.displayStatus === "published" ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={extending}
              onClick={() => void extend()}
            >
              {extending ? "延长中…" : "延长报价截止"}
            </button>
          ) : null}
          {d.displayStatus === "published" ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setAddendumOpen((prev) => !prev)}
            >
              <FileText size={15} /> 补遗 / 更正
            </button>
          ) : null}
        </div>
      </div>
      {actionError && (
        <div className="callout callout-amber" role="alert">
          <AlertCircle size={18} className="callout-ic" />
          <div className="callout-d">{actionError}</div>
        </div>
      )}
      {actionNotice && (
        <div className="callout callout-teal" role="status">
          <CheckCircle2 size={18} className="callout-ic" />
          <div className="callout-d">{actionNotice}</div>
        </div>
      )}
      {addendumOpen && (
        <div className="card" style={{ padding: 16, marginBottom: 16 }}>
          <div className="card-head">
            <div>
              <h2>发布补遗 / 更正</h2>
              <p>补遗会生成新的公告版本并公开留痕。涉及采购范围、供应商资格、评标办法或合同实质条款的变更，必须撤回后重发。</p>
            </div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>变更类型</label>
              <select
                className="sel"
                value={addendumType}
                onChange={(e) => setAddendumType(e.target.value as "clarification" | "correction")}
                disabled={addendumBusy}
              >
                <option value="clarification">澄清</option>
                <option value="correction">文字更正</option>
              </select>
            </div>
            <div className="field">
              <label>补遗标题</label>
              <input
                className="inp"
                value={addendumTitle}
                onChange={(e) => setAddendumTitle(e.target.value)}
                maxLength={120}
                disabled={addendumBusy}
              />
            </div>
            <div className="field full">
              <label>补遗内容</label>
              <textarea
                className="txa"
                value={addendumBody}
                onChange={(e) => setAddendumBody(e.target.value)}
                maxLength={4000}
                disabled={addendumBusy}
              />
            </div>
          </div>
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={addendumAttested}
              onChange={(e) => setAddendumAttested(e.target.checked)}
              disabled={addendumBusy}
            />
            <span>我确认本次补遗不改变采购范围、供应商资格和评标办法</span>
          </label>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={addendumBusy}
              onClick={() => void submitAddendum()}
            >
              {addendumBusy ? "发布中…" : "发布补遗"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={addendumBusy}
              onClick={() => setAddendumOpen(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}
      {(d.questions.length > 0 || d.status === "published") && (
        <div className="card" style={{ padding: 16, marginBottom: 16 }}>
          <div className="card-head">
            <div>
              <h2>供应商提问</h2>
              <p>答复会公开给全部供应商；答复不得改变采购范围、供应商资格或评标办法。</p>
            </div>
          </div>
          {d.questions.length === 0 ? (
            <p className="small muted">暂无供应商提问。</p>
          ) : (
            <div>
              {d.questions.map((question) => (
                <div key={question.id} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                    <span className="small" style={{ fontWeight: 600 }}>
                      {question.status === "answered" ? "已答复" : "待答复"}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 13.5 }}>{question.question}</p>
                  {question.answer ? (
                    <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 8, background: "var(--teal-50)", fontSize: 13 }}>
                      <div style={{ fontWeight: 600, marginBottom: 3 }}>采购方答复</div>
                      {question.answer}
                    </div>
                  ) : null}
                  {question.status === "pending" ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ marginTop: 8 }}
                      disabled={answeringId != null}
                      onClick={() => void answerQuestion(question.id)}
                    >
                      {answeringId === question.id ? "发布中…" : "公开答复"}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="detail-grid">
        <div className="detail-main">
          {callout}

          <section className="card pad">
            <div className="facts">
              <div className="fact">
                <div className="fact-k">预计金额</div>
                <div className="fact-v">
                  {displayValue(d)}
                  {d.hideBudget ? <small>对公众隐藏</small> : null}
                </div>
              </div>
              <div className="fact">
                <div className="fact-k">提交截止时间</div>
                <div className="fact-v">{fmtDate(d.deadline)}<small>{daysLabel(d.deadline)}</small></div>
              </div>
              <div className="fact">
                <div className="fact-k">交付地点</div>
                <div className="fact-v">{d.delivery || "—"}</div>
              </div>
              <div className="fact">
                <div className="fact-k">分类</div>
                <div className="fact-v">{d.category || "—"}</div>
              </div>
            </div>
            <div className="section-title">采购需求</div>
            <p className="prose">{d.description || "未填写描述。"}</p>
          </section>

          <section className="card pad">
            <div className="section-title">采购方与来源</div>
            <dl className="kv">
              <dt>采购机构</dt><dd>{d.buyerName || "—"}</dd>
              <dt>机构类型</dt><dd>{d.buyerType || "—"}</dd>
              <dt>来源</dt>
              <dd>
                {d.sourceUrl ? (
                  <a className="src-link" href={d.sourceUrl} target="_blank" rel="noopener noreferrer">
                    <Link2 size={14} /> {prettyUrl(d.sourceUrl)}
                  </a>
                ) : (
                  <span className="muted">未提供</span>
                )}
              </dd>
              <dt>采购联系人</dt>
              <dd>
                {d.contactEmail ? (
                  <>
                    {d.contactEmail} <span className="small muted">· 不公开</span>
                  </>
                ) : (
                  <span className="muted">—</span>
                )}
              </dd>
            </dl>
            {d.notes ? (
              <>
                <div className="section-title sp">给审核团队的备注</div>
                <p className="prose">{d.notes}</p>
              </>
            ) : null}
          </section>

          {d.attachments.length > 0 ? (
            <section className="card pad">
              <div className="section-title">附件</div>
              <div className="att-detail">
                {d.attachments.map((a) => (
                  <div className="att-item" key={a.name}>
                    <FileText size={15} />
                    <span className="att-name">{a.name}</span>
                    <span className="att-size">{a.size}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        <aside className="detail-aside">
          <section className="card pad">
            <div className="section-title" style={{ marginBottom: 12 }}>动态</div>
            {d.timeline.length === 0 ? (
              <p className="small muted">暂无动态。保存草稿或提交审核后，这里会记录进展。</p>
            ) : (
              <div className="timeline">
                {d.timeline.map((t, i) => (
                  <div className={"tl-item " + (t.tone || "")} key={i}>
                    <span className="tl-dot" />
                    <div className="tl-label">{t.label}</div>
                    <div className="tl-date">{fmtDate(t.at)}</div>
                    {t.note ? <div className="tl-note">{t.note}</div> : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card pad">
            <div className="publisher-mini">
              <span className="avatar">AB</span>
              <div>
                <div className="pub-name">Atlas Brasil</div>
                <div className="pub-role">板块运营方 · {board?.countryName || "巴西"}</div>
              </div>
            </div>
            <div className="verified-note">
              作为第三方内容发布。云境会对每条提交进行发布前审核，但不会独立核实每一项陈述。
            </div>
            <div className="label-demo">
              <span className="tag-soft">入驻方发布</span>
              <span className="tag-amber">平台未核验</span>
            </div>
          </section>
        </aside>
      </div>

      {preview ? (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setPreview(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="主站展示预览">
            <div className="modal-top">
              <div className="mt-title"><Eye size={16} /> 主站展示预览 <span className="mt-hint">— 该需求在云境的呈现效果</span></div>
              <button type="button" className="icon-btn" onClick={() => setPreview(false)} aria-label="关闭预览"><X size={18} /></button>
            </div>
            <div className="preview-chrome">
              <div className="pv-bar">
                <span className="pv-logo"><img src="/logo.png" alt="" />云境 · 国际采购平台</span>
                <div className="pv-nav">
                  <span>全球商机</span><span>中标情报</span><span>供应商库</span><span>采购需求</span><span>第三方服务</span>
                </div>
              </div>
              <div className="pv-body">
                <div className="pv-crumb">首页 / 全球商机 / 采购需求 / {d.ref}</div>
                <div className="pv-tags"><span className="pv-tag">入驻方发布</span><span className="pv-tag warn">平台未核验</span></div>
                <div className="pv-title">{d.title}</div>
                <div className="pv-sub">发布方：Atlas Brasil · {board?.countryName || "巴西"} · {d.category}</div>
                <div className="pv-facts">
                  <div className="pv-fact"><b>采购机构</b><span>{d.buyerName || "—"}</span></div>
                  <div className="pv-fact"><b>预计金额</b><span>{displayValue(d)}</span></div>
                  <div className="pv-fact"><b>截止时间</b><span>{fmtDate(d.deadline)}</span></div>
                  <div className="pv-fact"><b>交付地点</b><span>{d.delivery || "—"}</span></div>
                </div>
                <h3>需求说明</h3>
                <p>{d.description}</p>
                <h3>信息来源</h3>
                {d.sourceUrl ? (
                  <p>
                    <a className="src-link" href={d.sourceUrl} target="_blank" rel="noopener noreferrer">
                      <Link2 size={14} /> {prettyUrl(d.sourceUrl)}
                    </a>
                  </p>
                ) : (
                  <p className="muted">—</p>
                )}
                <p className="pv-note">
                  <strong>发布方：Atlas Brasil</strong> · 本内容由入驻方发布，平台审核仅核查发布规范，不构成对采购需求真实性的确认。
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

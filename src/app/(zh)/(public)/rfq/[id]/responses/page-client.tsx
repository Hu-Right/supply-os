"use client";

/**
 * 采购方响应与比价页
 *
 * @module app/(public)/rfq/[id]/responses/page-client
 * @description 只给项目 owner：截止前只显示份数，开标后按标包展示报价与比价矩阵。
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@/core/auth";
import { useLocale } from "@/core/i18n";
import { fetchProject, type ProjectDetail } from "@/features/procurement-demand/api";
import { ProjectQuestionsPanel } from "@/features/procurement-demand/ProjectQuestionsPanel";
import { ContractPanel } from "@/features/procurement-demand/ContractPanel";
import {
  fetchAwardLots,
  fetchBuyerResponses,
  fetchCompareMatrix,
  fetchSingleAward,
  submitSingleAward,
  closeProjectAsNoAward,
  submitAwardLots,
  reviewResponseCompliance,
  RFQ_COMPLIANCE_CHECK_ITEMS,
  type AwardLot,
  type BuyerResponseSummary,
  type CompareMatrix,
  type SingleAwardView,
} from "@/features/procurement-demand/response-buyer-api";

function fmtDate(epoch: number | null): string {
  return epoch ? new Date(epoch * 1000).toISOString().slice(0, 16).replace("T", " ") : "—";
}

export default function BuyerResponsesPageClient() {
  const params = useParams<{ id: string }>();
  const { authReady, authUser } = useAuth();
  const { t } = useLocale();
  const projectId = Number(params?.id);

  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [summary, setSummary] = useState<BuyerResponseSummary | null>(null);
  const [matrix, setMatrix] = useState<CompareMatrix | null>(null);
  const [awards, setAwards] = useState<AwardLot[]>([]);
  const [singleAward, setSingleAward] = useState<SingleAwardView | null>(null);
  const [singlePick, setSinglePick] = useState("");
  const [awardPick, setAwardPick] = useState<Record<number, string>>({});
  const [awardReason, setAwardReason] = useState("");
  const [awarding, setAwarding] = useState(false);
  const [awardError, setAwardError] = useState("");
  const [complianceBusy, setComplianceBusy] = useState<number | null>(null);
  const [complianceError, setComplianceError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!authReady || !authUser || !projectId) return;
    let cancelled = false;
    Promise.all([fetchProject(projectId), fetchBuyerResponses(projectId)])
      .then(([d, s]) => {
        if (cancelled) return;
        setDetail(d);
        setSummary(s);
        if (s.opened) {
          return Promise.all([
            fetchCompareMatrix(projectId),
            fetchAwardLots(projectId),
            fetchSingleAward(projectId),
          ]).then(([m, a, single]) => {
            if (cancelled) return;
            setMatrix(m);
            setAwards(a.awards ?? []);
            setSingleAward(single);
          });
        }
      })
      .catch((err) => { if (!cancelled) setError((err as Error).message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [authReady, authUser, projectId]);

  const lots = useMemo(() => {
    if (!matrix) return [];
    const byLot = new Map<string, { lotId: number | null; name: string; items: CompareMatrix["items"] }>();
    for (const item of matrix.items) {
      const key = item.lotId == null ? "__none__" : String(item.lotId);
      const current = byLot.get(key) ?? {
        lotId: item.lotId,
        name: item.lotId == null
          ? t("pc_unassigned_items")
          : (() => {
              const lot = detail?.lots.find((l) => l.id === item.lotId);
              return lot ? `${lot.lotNo} · ${lot.title || lot.lotNo}` : `LOT-${item.lotId}`;
            })(),
        items: [],
      };
      current.items.push(item);
      byLot.set(key, current);
    }
    return [...byLot.values()];
  }, [matrix, detail, t]);

  const projectLots = (detail?.lots ?? []).flatMap((lot) => (lot.id == null ? [] : [{ ...lot, id: lot.id }]));
  const canAward = Boolean(matrix && detail?.status === "published" && projectLots.length > 0 && awards.length === 0);
  const canSingleAward = Boolean(
    matrix
    && detail?.status === "published"
    && projectLots.length === 0
    && !singleAward
    && summary?.items.some((r) => r.status === "submitted" && r.complianceStatus === "pass"),
  );
  const canDeclareNoAward = Boolean(
    matrix && detail?.status === "published" && !singleAward && awards.length === 0,
  );

  const submitAwards = async () => {
    if (awardReason.trim().length < 10) {
      setAwardError(t("quote_award_reason_required"));
      return;
    }
    const payload = projectLots.map((lot) => ({
      lotId: lot.id,
      responseId: Number(awardPick[lot.id] ?? 0),
    }));
    if (payload.some((p) => p.lotId == null || !p.responseId)) {
      setAwardError(t("quote_award_required"));
      return;
    }
    setAwarding(true);
    setAwardError("");
    try {
      const res = await submitAwardLots(projectId, payload, awardReason.trim());
      setAwards(res.awards);
    } catch (err) {
      setAwardError((err as Error).message || t("pc_err_generic"));
    } finally {
      setAwarding(false);
    }
  };

  const refreshAfterCompliance = async () => {
    const nextSummary = await fetchBuyerResponses(projectId);
    setSummary(nextSummary);
    if (nextSummary.opened) {
      const [nextMatrix, nextAwards, nextSingle] = await Promise.all([
        fetchCompareMatrix(projectId),
        fetchAwardLots(projectId),
        fetchSingleAward(projectId),
      ]);
      setMatrix(nextMatrix);
      setAwards(nextAwards.awards ?? []);
      setSingleAward(nextSingle);
    }
  };

  const submitSingleAwardNow = async () => {
    if (awardReason.trim().length < 10) {
      setAwardError(t("quote_award_reason_required"));
      return;
    }
    const responseId = Number(singlePick);
    if (!responseId) {
      setAwardError(t("quote_award_required"));
      return;
    }
    setAwarding(true);
    setAwardError("");
    try {
      await submitSingleAward(projectId, responseId, awardReason.trim());
      setSinglePick("");
      await refreshAfterCompliance();
    } catch (err) {
      setAwardError((err as Error).message || t("pc_err_generic"));
    } finally {
      setAwarding(false);
    }
  };

  const declareNoAward = async () => {
    const reason = window.prompt(t("quote_no_award_prompt"), "");
    if (reason === null) return;
    if (reason.trim().length < 4) {
      setAwardError(t("quote_no_award_reason_required"));
      return;
    }
    setAwarding(true);
    setAwardError("");
    try {
      await closeProjectAsNoAward(projectId, reason.trim());
      setAwardReason("");
      setSinglePick("");
      setDetail(await fetchProject(projectId));
      await refreshAfterCompliance();
    } catch (err) {
      setAwardError((err as Error).message || t("pc_err_generic"));
    } finally {
      setAwarding(false);
    }
  };

  const markCompliant = async (r: BuyerResponseSummary["items"][number]) => {
    const itemsText = RFQ_COMPLIANCE_CHECK_ITEMS.map((item) => `· ${item.label}`).join("\n");
    if (!window.confirm(`确认已逐项核对以下内容，并通过 ${r.company} 的符合性审查？\n\n${itemsText}`)) return;
    setComplianceBusy(r.responseId);
    setComplianceError("");
    try {
      const checklist = Object.fromEntries(RFQ_COMPLIANCE_CHECK_ITEMS.map((item) => [item.key, true]));
      await reviewResponseCompliance(projectId, r.responseId, "pass", checklist);
      await refreshAfterCompliance();
    } catch (err) {
      setComplianceError((err as Error).message || t("pc_err_generic"));
    } finally {
      setComplianceBusy(null);
    }
  };

  const markDisqualified = async (r: BuyerResponseSummary["items"][number]) => {
    const note = window.prompt(`请填写 ${r.company} 的报价不符合要求的原因（至少 4 个字）`, "");
    if (note === null) return;
    if (note.trim().length < 4) {
      setComplianceError("不通过必须填写不少于 4 个字的原因");
      return;
    }
    setComplianceBusy(r.responseId);
    setComplianceError("");
    try {
      await reviewResponseCompliance(projectId, r.responseId, "fail", undefined, note.trim());
      await refreshAfterCompliance();
    } catch (err) {
      setComplianceError((err as Error).message || t("pc_err_generic"));
    } finally {
      setComplianceBusy(null);
    }
  };

  const complianceLabel = (s: string) =>
    s === "pass" ? t("quote_compliance_pass") : s === "fail" ? t("quote_compliance_fail") : t("quote_compliance_pending");

  if (!authReady || loading) return <div className="py-16 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;
  if (!authUser) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-sm text-secondary-600">{t("quote_login")}</p>
        <Link href={`/rfq/${projectId}/publish`} className="mt-3 inline-block text-sm font-semibold text-teal-700 underline">{t("quote_back")}</Link>
      </div>
    );
  }
  if (error) return <div className="mx-auto max-w-xl px-4 py-16 text-center text-sm text-red-600">{error}</div>;
  if (!detail || !summary) return <div className="py-16 text-center text-sm text-secondary-400">{t("pc_load_failed")}</div>;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={`/rfq/${projectId}/publish`} className="text-xs font-semibold text-teal-700 hover:underline">{t("quote_responses_back")}</Link>
          <h1 className="mt-1 text-xl font-extrabold text-secondary-900">{t("quote_responses_title")}</h1>
          <p className="mt-0.5 text-xs text-secondary-500">{detail.titleZh || detail.titleEn} · {detail.reference}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${summary.opened ? "bg-teal-100 text-teal-800" : "bg-amber-100 text-amber-800"}`}>
          {summary.opened ? t("quote_responses_opened") : t("quote_responses_sealed")}
        </span>
      </div>

      <div className="mb-4">
        <ProjectQuestionsPanel
          projectId={detail.id}
          mode="buyer"
          questions={detail.questions ?? []}
          projectStatus={detail.status}
          deadlineAt={detail.quoteDeadlineAt}
        />
      </div>

      {detail.status === "closed" && detail.closeReason === "awarded" && (
        <div className="mb-4">
          <ContractPanel projectId={projectId} mode="buyer" />
        </div>
      )}

      {!summary.opened ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-8 text-center">
          <p className="text-sm font-semibold text-amber-900">{t("quote_responses_sealed_hint", { count: summary.count })}</p>
          <p className="mt-1 text-xs text-amber-700">{t("quote_responses_sealed_note")}</p>
        </div>
      ) : (
        <div className="grid gap-4">
          <section className="rounded-xl border border-secondary-200 bg-white">
            <div className="border-b border-secondary-100 px-4 py-2.5 text-sm font-bold text-secondary-800">{t("quote_responses_totals")}</div>
            {complianceError && <p className="border-b border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-700">{complianceError}</p>}
            <div className="divide-y divide-secondary-100">
              {summary.items.map((r) => (
                <div key={r.responseId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-secondary-800">{r.company}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        r.complianceStatus === "pass"
                          ? "bg-teal-50 text-teal-700"
                          : r.complianceStatus === "fail"
                            ? "bg-rose-50 text-rose-700"
                            : "bg-amber-50 text-amber-700"
                      }`}>
                        {complianceLabel(r.complianceStatus)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-secondary-500">{t("quote_responses_submitted")}: {fmtDate(r.submittedAt)}</div>
                    <div className="mt-0.5 text-xs text-secondary-500">
                      {t("quote_supplier_type_declaration")}:{" "}
                      {r.supplierTypeDeclaration
                        ? t(`quote_supplier_type_${r.supplierTypeDeclaration}`)
                        : t("quote_supplier_type_undeclared")}
                    </div>
                    {r.complianceNote && <div className="mt-0.5 text-xs text-secondary-500">{r.complianceNote}</div>}
                    {(r.incoterm || r.leadTimeDays != null || r.validityDays != null) && (
                      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-secondary-500">
                        {r.incoterm && <span>{t("pc_incoterm")}: {r.incoterm}{r.incotermPlace ? ` ${r.incotermPlace}` : ""}</span>}
                        {r.leadTimeDays != null && <span>{t("quote_lead_time")}: {r.leadTimeDays}</span>}
                        {r.validityDays != null && <span>{t("quote_validity")}: {r.validityDays}</span>}
                        {r.taxIncluded && <span>{t("quote_tax_included")}</span>}
                      </div>
                    )}
                    {r.remark && <div className="mt-0.5 whitespace-pre-line text-xs text-secondary-500">{r.remark}</div>}
                    {r.files.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-2 text-xs">
                        {r.files.map((f) => (
                          <a key={f.fileUrl} href={f.fileUrl} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 hover:underline">
                            {f.fileName}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="font-bold text-teal-700">{r.total ?? "—"} {r.currency ?? ""}</span>
                  {r.status === "submitted" && r.complianceStatus !== "pass" && (
                    <button
                      type="button"
                      disabled={complianceBusy === r.responseId}
                      onClick={() => void markCompliant(r)}
                      className="rounded-lg border border-teal-300 bg-teal-50 px-2 py-1 text-xs font-semibold text-teal-700 disabled:opacity-50"
                    >
                      {t("quote_compliance_pass")}
                    </button>
                  )}
                  {r.status === "submitted" && r.complianceStatus !== "fail" && (
                    <button
                      type="button"
                      disabled={complianceBusy === r.responseId}
                      onClick={() => void markDisqualified(r)}
                      className="rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 disabled:opacity-50"
                    >
                      {t("quote_compliance_fail")}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {singleAward ? (
            <section className="rounded-xl border border-teal-200 bg-teal-50 p-4">
              <h2 className="text-sm font-bold text-teal-900">{t("quote_award_result")}</h2>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-teal-900">
                <span className="font-semibold">{singleAward.company}</span>
                <span className="font-bold">{singleAward.amount ?? "—"} {singleAward.currency ?? ""}</span>
              </div>
              <p className="mt-2 text-xs text-teal-800">{singleAward.reason}</p>
              <Link href={`/rfq/${projectId}/result`} className="mt-3 inline-block text-xs font-semibold text-teal-700 underline">
                {t("awardPublicView")}
              </Link>
            </section>
          ) : canSingleAward ? (
            <section className="rounded-xl border border-secondary-200 bg-white p-4">
              <h2 className="text-sm font-bold text-secondary-800">{t("quote_award_title")}</h2>
              <p className="mt-0.5 text-xs text-secondary-500">{t("quote_award_hint")}</p>
              <div className="mt-3 grid gap-2">
                <select
                  value={singlePick}
                  onChange={(e) => setSinglePick(e.target.value)}
                  className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
                >
                  <option value="">{t("quote_award_pick")}</option>
                  {summary.items.filter((r) => r.status === "submitted" && r.complianceStatus === "pass").map((r) => (
                    <option key={r.responseId} value={r.responseId}>{r.company} · {r.total ?? "—"} {r.currency ?? ""}</option>
                  ))}
                </select>
              </div>
              <label className="mt-3 grid gap-1 text-xs font-semibold text-secondary-600">
                {t("quote_award_reason")}
                <textarea
                  value={awardReason}
                  onChange={(e) => setAwardReason(e.target.value)}
                  rows={2}
                  className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                  placeholder={t("quote_award_reason_ph")}
                />
              </label>
              {awardError && <p className="mt-2 text-xs text-red-600">{awardError}</p>}
              <button
                type="button"
                disabled={awarding}
                onClick={() => void submitSingleAwardNow()}
                className="mt-3 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {awarding ? t("pc_submitting") : t("quote_award_submit")}
              </button>
            </section>
          ) : null}

          {awards.length > 0 ? (
            <section className="rounded-xl border border-teal-200 bg-teal-50">
              <div className="border-b border-teal-200 px-4 py-2.5 text-sm font-bold text-teal-900">{t("quote_award_result")}</div>
              <div className="divide-y divide-teal-200">
                {awards.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <span className="font-semibold text-teal-900">{a.lotNo} · {a.lotTitle}</span>
                    <span className="text-teal-800">{a.company}</span>
                    <span className="font-bold text-teal-900">{a.amount ?? "—"} {a.currency ?? ""}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : canAward ? (
            <section className="rounded-xl border border-secondary-200 bg-white p-4">
              <h2 className="text-sm font-bold text-secondary-800">{t("quote_award_title")}</h2>
              <p className="mt-0.5 text-xs text-secondary-500">{t("quote_award_hint")}</p>
              <div className="mt-3 grid gap-2">
                {projectLots.map((lot) => (
                  <label key={lot.id} className="grid items-center gap-2 sm:grid-cols-[1fr_280px]">
                    <span className="text-sm text-secondary-700">{lot.lotNo} · {lot.title}</span>
                    <select
                      value={awardPick[lot.id] ?? ""}
                      onChange={(e) => setAwardPick((prev) => ({ ...prev, [lot.id]: e.target.value }))}
                      className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
                    >
                      <option value="">{t("quote_award_pick")}</option>
                      {summary.items.filter((r) => r.status === "submitted" && r.complianceStatus === "pass").map((r) => (
                        <option key={r.responseId} value={r.responseId}>{r.company} · {r.total ?? "—"} {r.currency ?? ""}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <label className="mt-3 grid gap-1 text-xs font-semibold text-secondary-600">
                {t("quote_award_reason")}
                <textarea
                  value={awardReason}
                  onChange={(e) => setAwardReason(e.target.value)}
                  rows={2}
                  className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                  placeholder={t("quote_award_reason_ph")}
                />
              </label>
              {awardError && <p className="mt-2 text-xs text-red-600">{awardError}</p>}
              <button
                type="button"
                disabled={awarding}
                onClick={() => void submitAwards()}
                className="mt-3 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {awarding ? t("pc_submitting") : t("quote_award_submit")}
              </button>
            </section>
          ) : null}
          {canDeclareNoAward && (
            <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
              <h2 className="text-sm font-bold text-amber-900">{t("quote_no_award_title")}</h2>
              <p className="mt-1 text-xs text-amber-800">{t("quote_no_award_hint")}</p>
              {awardError && <p className="mt-2 text-xs text-red-600">{awardError}</p>}
              <button
                type="button"
                disabled={awarding}
                onClick={() => void declareNoAward()}
                className="mt-3 rounded-lg border border-amber-400 bg-white px-4 py-2 text-sm font-semibold text-amber-900 disabled:opacity-50"
              >
                {awarding ? t("pc_submitting") : t("quote_no_award_submit")}
              </button>
            </section>
          )}
          {lots.map((lot) => (
            <section key={lot.lotId ?? "none"} className="rounded-xl border border-secondary-200 bg-white">
              <div className="border-b border-secondary-100 px-4 py-2.5 text-sm font-bold text-secondary-800">
                {t("quote_responses_lot")}: {lot.name}
              </div>
              <div className="divide-y divide-secondary-100">
                {lot.items.map((item) => (
                  <div key={item.itemId ?? item.name} className="px-4 py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-secondary-800">{item.name}{item.spec ? ` · ${item.spec}` : ""}</span>
                      <span className="text-xs text-secondary-500">{item.quantity ?? "—"} {item.unit ?? ""}</span>
                    </div>
                    <div className="mt-2 overflow-x-auto">
                      <div className="min-w-[520px] divide-y divide-secondary-100">
                        {item.offers.map((o) => (
                          <div key={`${item.itemId}-${o.supplierId}`} className="grid grid-cols-[1fr_100px_80px_120px] gap-2 py-1.5 text-xs text-secondary-600">
                            <span>{o.company}</span>
                            <span className="font-semibold text-secondary-800">{o.unitPrice ?? "—"}</span>
                            <span>{o.leadTimeDays == null ? "—" : `${o.leadTimeDays} d`}</span>
                            <span>{o.brandModel ?? "—"}</span>
                          </div>
                        ))}
                        {item.offers.length === 0 && <p className="py-2 text-xs text-secondary-400">{t("quote_responses_no_offers")}</p>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

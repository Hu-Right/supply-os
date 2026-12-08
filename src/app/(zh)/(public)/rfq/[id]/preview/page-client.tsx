"use client";

/**
 * /rfq/[id]/preview — 供应商视角预览
 *
 * @module app/(public)/rfq/[id]/preview/page-client
 * @description 读取 owner-only 的 preview API，按公开详情同一套裁剪规则渲染；
 *              用于发布前确认供应商实际看到的内容。
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLocale } from "@/core/i18n";
import { fetchProjectPreview, type ProjectDetail } from "@/features/procurement-demand/api";

function fmtDate(epoch: number | null): string {
  return epoch ? new Date(epoch * 1000).toISOString().slice(0, 10) : "—";
}

export default function RfqPreviewPageClient() {
  const params = useParams<{ id: string }>();
  const { t } = useLocale();
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setSubmitted(new URLSearchParams(window.location.search).get("version") === "submitted");
  }, []);

  useEffect(() => {
    if (!params?.id) return;
    let cancelled = false;
    fetchProjectPreview(Number(params.id), submitted ? "submitted" : undefined)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((err) => { if (!cancelled) setError((err as Error).message); });
    return () => { cancelled = true; };
  }, [params?.id, submitted]);

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-sm font-semibold text-secondary-700">{error}</p>
        <Link href="/rfq" className="mt-4 inline-block text-sm font-semibold text-teal-700 underline">
          {t("pc_preview_back")}
        </Link>
      </div>
    );
  }
  if (!detail) return <div className="py-16 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;

  const items = detail.items ?? [];
  const lots = detail.lots ?? [];

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
        <div>
          <div className="text-sm font-bold text-amber-800">{t("pc_preview_supplier")}</div>
          <p className="mt-0.5 text-xs text-amber-700">{t("pc_preview_banner")}</p>
          <div className="mt-2 flex gap-2 text-[11px]">
            <Link
              href={`/rfq/${params?.id ?? ""}/preview`}
              className={`rounded-full px-2.5 py-1 font-semibold ${submitted ? "bg-white text-amber-700" : "bg-amber-700 text-white"}`}
            >
              {t("pc_preview_current")}
            </Link>
            <Link
              href={`/rfq/${params?.id ?? ""}/preview?version=submitted`}
              className={`rounded-full px-2.5 py-1 font-semibold ${submitted ? "bg-amber-700 text-white" : "bg-white text-amber-700"}`}
            >
              {t("pc_preview_submitted")}
            </Link>
          </div>
        </div>
        <Link
          href={`/rfq/${params?.id ?? ""}/publish`}
          className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800"
        >
          {t("pc_preview_back")}
        </Link>
      </div>

      <div className="rounded-xl border border-secondary-200 bg-white">
        <header className="border-b border-secondary-100 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-secondary-100 px-1.5 py-0.5 text-[10px] font-bold text-secondary-500">
              {t("pc_doc_draft")}
            </span>
            <span className="text-[11px] text-secondary-400">{detail.reference}</span>
            <span className="text-[11px] text-secondary-400">{t(`pc_method_${detail.method}`)}</span>
          </div>
          <h1 className="mt-1 text-xl font-extrabold text-secondary-900">{detail.titleZh || detail.titleEn}</h1>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary-500">
            <span>{t("pc_buyer_org")}：{detail.buyerOrgName || "—"}</span>
            <span>{t("pc_quoteDeadline")}：{fmtDate(detail.quoteDeadlineAt)}</span>
            {detail.budgetAmount != null && (
              <span>{t("pc_budget")}：{detail.budgetAmount.toLocaleString()} {detail.budgetCurrency ?? ""}</span>
            )}
          </div>
        </header>

        <div className="grid gap-5 px-5 py-4">
          {detail.background && (
            <section>
              <h2 className="text-xs font-bold text-secondary-600">{t("pc_background")}</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-secondary-700">{detail.background}</p>
            </section>
          )}
          {detail.usageEnv && (
            <section>
              <h2 className="text-xs font-bold text-secondary-600">{t("pc_usageEnv")}</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-secondary-700">{detail.usageEnv}</p>
            </section>
          )}

          <section>
            <h2 className="text-xs font-bold text-secondary-600">{t("pc_items")}</h2>
            {lots.length === 0 ? (
              <p className="mt-2 text-sm text-secondary-400">{t("pc_lot_empty_hint")}</p>
            ) : (
              <div className="mt-2 grid gap-3">
                {lots.map((lot) => {
                  const lotItems = items.filter((it) => it.lotId === lot.id);
                  return (
                    <div key={lot.lotNo} className="rounded-lg border border-secondary-200">
                      <div className="flex flex-wrap items-center gap-2 border-b border-secondary-100 px-3 py-2">
                        <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{lot.lotNo}</span>
                        <span className="text-sm font-bold text-secondary-800">{lot.title || lot.lotNo}</span>
                        <span className="text-[11px] text-secondary-400">
                          {t("pc_lot_preview_items", { count: lotItems.length })}
                        </span>
                      </div>
                      {lot.scopeNote && (
                        <p className="px-3 pt-2 text-xs text-secondary-600">{lot.scopeNote}</p>
                      )}
                      <div className="divide-y divide-secondary-100 px-3">
                        {lotItems.map((it) => (
                          <div key={it.id} className="grid grid-cols-[minmax(0,1fr)_90px_70px] gap-2 py-2 text-xs text-secondary-700">
                            <span>{it.nameZh}{it.spec ? ` · ${it.spec}` : ""}</span>
                            <span className="text-right">{it.quantity ?? "—"} {it.qtyUnit}</span>
                            <span className="text-right text-secondary-400">{it.alternativesAllowed ? t("pc_yes") : "—"}</span>
                          </div>
                        ))}
                      </div>
                      <dl className="grid gap-x-4 gap-y-1 px-3 pb-2 text-2xs text-secondary-500 sm:grid-cols-2">
                        {lot.qualificationRequirements && (
                          <div><dt className="font-semibold">{t("pc_lot_qualification")}</dt><dd>{lot.qualificationRequirements}</dd></div>
                        )}
                        {lot.technicalRequirements && (
                          <div><dt className="font-semibold">{t("pc_lot_technical")}</dt><dd>{lot.technicalRequirements}</dd></div>
                        )}
                        {lot.acceptanceMethod && (
                          <div><dt className="font-semibold">{t("pc_lot_acceptance")}</dt><dd>{lot.acceptanceMethod}</dd></div>
                        )}
                        {lot.warrantyTerms && (
                          <div><dt className="font-semibold">{t("pc_lot_warranty")}</dt><dd>{lot.warrantyTerms}</dd></div>
                        )}
                        {lot.deliveryDays != null && (
                          <div><dt className="font-semibold">{t("pc_lot_delivery_days")}</dt><dd>{lot.deliveryDays}</dd></div>
                        )}
                      </dl>
                    </div>
                  );
                })}
              </div>
            )}
            {items.some((it) => !it.lotId) && (
              <div className="mt-2 rounded-lg border border-secondary-200 px-3 py-2 text-xs text-secondary-600">
                <div className="font-semibold">{t("pc_unassigned_items")}</div>
                {items.filter((it) => !it.lotId).map((it) => (
                  <div key={it.id} className="mt-1 flex justify-between gap-2">
                    <span>{it.nameZh}</span>
                    <span>{it.quantity ?? "—"} {it.qtyUnit}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="grid gap-2 border-t border-secondary-100 pt-4 text-xs text-secondary-600 sm:grid-cols-2">
            <h2 className="text-xs font-bold text-secondary-600 sm:col-span-2">{t("pc_trade_section")}</h2>
            {detail.paymentTerms && <p>{t("pc_paymentTerms")}：{detail.paymentTerms}</p>}
            {detail.incoterm && <p>{t("pc_incoterm")}：{detail.incoterm} {detail.incotermPlace}</p>}
            {detail.deliveryCity && <p>{t("pc_deliveryCity")}：{detail.deliveryCountry} {detail.deliveryCity}</p>}
            {detail.qtyTolerance && <p>{t("pc_qty_tolerance")}：{detail.qtyTolerance}</p>}
          </section>
        </div>
      </div>
    </div>
  );
}

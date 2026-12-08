"use client";

/**
 * /rfq/[id]/preview — 供应商视角公告预览
 *
 * @module app/(public)/rfq/[id]/preview/page-client
 * @description 按 `/procurement/notice/{id}` 的公告详情结构渲染：
 *              面包屑 → 标题 → 基本信息表 → 公告概览 → 采购内容 → 资格与商务。
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLocale } from "@/core/i18n";
import {
  NoticeBasicInfoCard,
  NoticeSectionHeader,
} from "@/features/procurement/components/NoticeBasicInfoCard";
import { fetchProjectPreview, type ProjectDetail } from "@/features/procurement-demand/api";

function fmtDate(epoch: number | null): string {
  return epoch ? new Date(epoch * 1000).toISOString().slice(0, 10) : "—";
}

export default function RfqAnnouncementPreviewPage() {
  const params = useParams<{ id: string }>();
  const { t, locale } = useLocale();
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState<"current" | "submitted">("current");

  useEffect(() => {
    if (typeof window === "undefined") return;
    setVersion(new URLSearchParams(window.location.search).get("version") === "submitted" ? "submitted" : "current");
  }, []);

  useEffect(() => {
    if (!params?.id) return;
    let cancelled = false;
    fetchProjectPreview(Number(params.id), version === "submitted" ? "submitted" : undefined)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((err) => { if (!cancelled) setError((err as Error).message); });
    return () => { cancelled = true; };
  }, [params?.id, version]);

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-sm font-semibold text-slate-700">{error}</p>
        <Link href="/rfq" className="mt-4 inline-block text-sm font-semibold text-teal-700 underline">
          {t("pc_preview_back")}
        </Link>
      </div>
    );
  }
  if (!detail) return <div className="py-16 text-center text-sm text-slate-400">{t("pc_loading")}</div>;

  const zh = locale === "zh";
  const t2 = (cn: string, en: string) => (zh ? cn : en);
  const lots = detail.lots ?? [];
  const items = detail.items ?? [];
  const buyer = detail.buyerOrgName || "—";
  const publishDate = fmtDate(detail.publishedAt ?? detail.createdAt);
  const deadline = fmtDate(detail.quoteDeadlineAt);
  const budget = detail.budgetAmount != null
    ? `${detail.budgetAmount.toLocaleString("en-US")} ${detail.budgetCurrency ?? ""}`
    : null;
  const compliance = detail.compliance as { flags?: string[]; note?: string } | null;
  const guaranteeLines = (detail.guaranteeConfig ?? []).map((g) => {
    const name = g.type === "other" ? g.otherName || t("pc_guar_other") : t(`pc_guar_${g.type}`);
    const value = g.value == null ? "" : ` · ${g.value}${g.basis === "percent" ? "%" : ""}`;
    const note = g.note ? ` · ${g.note}` : "";
    return `${name} · ${t(`pc_gform_${g.form}`)}${value}${note}`;
  });

  return (
    <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-6">
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
        <div className="text-sm font-bold text-amber-800">{t2("供应商视角公告预览", "Supplier announcement preview")}</div>
        <p className="mt-0.5 text-xs text-amber-700">
          {t2("这是供应商将看到的公告详情；发布前请确认内容、标包和截止时间。", "This is the notice detail suppliers will see; check content, lots and deadline before publishing.")}
        </p>
        <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
          <a
            href={`/rfq/${params?.id ?? ""}/preview`}
            className={`rounded-full px-2.5 py-1 font-semibold ${version === "current" ? "bg-amber-700 text-white" : "bg-white text-amber-700"}`}
          >
            {t("pc_preview_current")}
          </a>
          <a
            href={`/rfq/${params?.id ?? ""}/preview?version=submitted`}
            className={`rounded-full px-2.5 py-1 font-semibold ${version === "submitted" ? "bg-amber-700 text-white" : "bg-white text-amber-700"}`}
          >
            {t("pc_preview_submitted")}
          </a>
          <Link href={`/rfq/${params?.id ?? ""}/publish`} className="ml-auto font-semibold text-amber-800 underline">
            {t("pc_preview_back")}
          </Link>
        </div>
      </div>

      <nav className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Link href="/" className="hover:text-teal-700">{t2("首页", "Home")}</Link>
        <span className="text-slate-300">/</span>
        <Link href="/procurement" className="hover:text-teal-700">{t2("全球商机", "Global opportunities")}</Link>
        <span className="text-slate-300">/</span>
        <span className="font-medium text-slate-700">{t2("公告预览", "Notice preview")}</span>
      </nav>

      <section className="border border-slate-200 bg-white">
        <div className="px-4 py-4 sm:px-5">
          <h1 className="text-xl font-extrabold leading-snug text-slate-900 sm:text-2xl">
            {detail.titleZh || detail.titleEn}
          </h1>
          <p className="mt-2 text-xs text-slate-400">
            {detail.reference} · {buyer}
          </p>
        </div>
      </section>

      <NoticeBasicInfoCard
        labels={{
          title: t2("基本信息", "Basic information"),
          reference: t2("参考编号", "Reference"),
          buyer: t2("机构", "Buyer"),
          country: t2("国家/地区", "Country/region"),
          noticeType: t2("采购类型", "Type"),
          publishDate: t2("发布时间", "Published"),
          deadline: t2("截止时间", "Deadline"),
          industry: t2("行业", "Industry"),
          budget: t2("预算/金额", "Budget/amount"),
          sourcePlatform: t2("来源平台", "Source"),
          incoterm: t2("贸易术语", "Incoterms"),
          paymentTerms: t2("付款方式", "Payment"),
        }}
        reference={detail.reference}
        buyer={buyer}
        country={detail.deliveryCountry || null}
        noticeType={t(`pc_method_${detail.method}`)}
        publishDate={publishDate}
        deadline={deadline}
        industry={null}
        budget={budget}
        budgetPlaceholder="—"
        incoterm={detail.incoterm ? `${detail.incoterm} ${detail.incotermPlace}` : null}
        paymentTerms={detail.paymentTerms || null}
      />

      <section className="border border-slate-200 bg-white">
        <NoticeSectionHeader title={t2("公告概览", "Announcement overview")} />
        <div className="space-y-1 px-4 py-3 text-sm text-slate-700">
          <p>{t2("采购标的分类", "Category")}：{detail.objectTypes.map((o) => t(`pc_obj_${o}`)).join(" / ") || "—"}</p>
          <p>{t2("采购方式", "Procurement method")}：{t(`pc_method_${detail.method}`)}</p>
          <p>{t2("采购性质", "Nature")}：{t(`pc_purpose_${detail.purpose}`)}</p>
          <p>{t2("预算金额", "Budget")}：{budget ?? "—"}</p>
          <p>{t2("交付地点", "Delivery")}：{detail.deliveryCountry} {detail.deliveryCity} {detail.deliveryAddress}</p>
          <p>{t2("最晚交付", "Latest delivery")}：{detail.deadlineDate || "—"}</p>
          <p>
            {t2("分批交付", "Batch delivery")}：{detail.batchDelivery ? t("pc_yes") : t("pc_no")}
            {detail.batchNote ? ` · ${detail.batchNote}` : ""}
          </p>
          {detail.installNeeds.length > 0 && (
            <p>{t2("安装调试", "Installation")}：{detail.installNeeds.map((o) => t(`pc_install_${o}`)).join(" / ")}</p>
          )}
          {detail.logisticsNote && (
            <p>{t2("运输/清关", "Logistics")}：{detail.logisticsNote}</p>
          )}
        </div>
      </section>

      {(detail.background || detail.usageEnv) && (
        <section className="border border-slate-200 bg-white">
          <NoticeSectionHeader title={t2("采购说明", "Description")} />
          <div className="space-y-2 px-4 py-3 text-sm leading-relaxed text-slate-700">
            {detail.background && <p className="whitespace-pre-wrap">{detail.background}</p>}
            {detail.usageEnv && <p className="whitespace-pre-wrap">{detail.usageEnv}</p>}
          </div>
        </section>
      )}

      <section className="border border-slate-200 bg-white">
        <NoticeSectionHeader title={t2("采购内容", "Scope")} />
        <div className="px-4 py-3">
          {lots.length === 0 && items.length === 0 ? (
            <p className="text-sm text-slate-400">{t("pc_lot_empty_hint")}</p>
          ) : (
            <div className="space-y-3">
              {lots.map((lot) => {
                const rows = items.filter((it) => it.lotId === lot.id);
                return (
                  <div key={lot.lotNo} className="border border-slate-200">
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
                      <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{lot.lotNo}</span>
                      <span className="text-sm font-bold text-slate-800">{lot.title || lot.lotNo}</span>
                      {lot.scopeNote && <span className="text-xs text-slate-500">{lot.scopeNote}</span>}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {rows.map((it) => (
                        <div key={it.id} className="grid gap-2 px-3 py-2 text-sm text-slate-700 sm:grid-cols-[minmax(0,1fr)_120px_80px]">
                          <span>{it.nameZh}{it.spec ? ` · ${it.spec}` : ""}</span>
                          <span className="sm:text-right">{it.quantity ?? "—"} {it.qtyUnit}</span>
                          <span className="text-xs text-slate-400 sm:text-right">
                            {it.alternativesAllowed ? t("pc_yes") : "—"}
                          </span>
                        </div>
                      ))}
                    </div>
                    <dl className="grid gap-x-4 gap-y-1 border-t border-slate-100 px-3 py-2 text-xs text-slate-600 sm:grid-cols-2">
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
                      {lot.deliveryNote && (
                        <div><dt className="font-semibold">{t("pc_lot_delivery_note")}</dt><dd>{lot.deliveryNote}</dd></div>
                      )}
                      {lot.awardMethod && (
                        <div><dt className="font-semibold">{t("pc_lot_award_method")}</dt><dd>{t(`pc_lot_award_${lot.awardMethod}`)}</dd></div>
                      )}
                      {lot.awardNote && (
                        <div><dt className="font-semibold">{t("pc_lot_award_note")}</dt><dd>{lot.awardNote}</dd></div>
                      )}
                    </dl>
                  </div>
                );
              })}
              {items.filter((it) => !it.lotId).map((it) => (
                <div key={it.id} className="grid gap-2 border border-slate-200 px-3 py-2 text-sm text-slate-700 sm:grid-cols-[minmax(0,1fr)_120px_80px]">
                  <span>{it.nameZh}{it.spec ? ` · ${it.spec}` : ""}</span>
                  <span className="sm:text-right">{it.quantity ?? "—"} {it.qtyUnit}</span>
                  <span />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="border border-slate-200 bg-white">
        <NoticeSectionHeader title={t2("附件", "Attachments")} />
        <div className="px-4 py-3">
          {(detail.attachments ?? []).length === 0 ? (
            <p className="text-sm text-slate-400">{t2("暂无附件", "No attachments")}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {(detail.attachments ?? []).map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <a
                    href={a.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-teal-700 hover:underline"
                  >
                    {a.filename}
                  </a>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                    {t(`pc_attach_${a.kind}`)}
                  </span>
                  {a.lotNo && (
                    <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[11px] text-teal-700">
                      {a.lotNo}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-400">
                    {(a.sizeBytes / 1024).toFixed(1)} KB
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="border border-slate-200 bg-white">
        <NoticeSectionHeader title={t2("资格条件", "Qualification")} />
        <div className="grid gap-2 px-4 py-3 text-sm text-slate-700 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <span className="font-semibold">{t2("资质要求", "Requirements")}：</span>
            {detail.certRequirements.length > 0
              ? detail.certRequirements.map((r) => `${r.name}${r.mandatory ? `（${t("pc_cert_mandatory")}）` : ""}`).join("；")
              : "—"}
          </div>
          <p><span className="font-semibold">{t("pc_supplierType")}：</span>{t(`pc_supplier_type_${detail.supplierType}`)}</p>
          <p>
            <span className="font-semibold">{t("pc_allow_partial_bid")}：</span>
            {detail.allowPartialBid ? t("pc_yes") : t("pc_no")}
            {detail.allowPartialBid && detail.maxAwardLots != null
              ? ` · ${t("pc_max_award_lots")} ${detail.maxAwardLots}`
              : ""}
          </p>
          <div className="sm:col-span-2">
            <span className="font-semibold">{t("pc_compliance")}：</span>
            {compliance?.flags?.length
              ? compliance.flags.map((f) => t(`pc_comp_${f}`)).join(" / ")
              : "—"}
            {compliance?.note ? ` · ${compliance.note}` : ""}
          </div>
        </div>
      </section>

      <section className="border border-slate-200 bg-white">
        <NoticeSectionHeader title={t2("商务条款", "Commercial terms")} />
        <div className="grid gap-2 px-4 py-3 text-sm text-slate-700 sm:grid-cols-2">
          <p><span className="font-semibold">{t2("采购方式", "Method")}：</span>{t(`pc_method_${detail.method}`)}</p>
          <p><span className="font-semibold">{t("pc_quoteDeadline")}：</span>{deadline}</p>
          <p><span className="font-semibold">{t("pc_paymentTerms")}：</span>{detail.paymentTerms || "—"}</p>
          <p><span className="font-semibold">{t("pc_incoterm")}：</span>{detail.incoterm || "—"} {detail.incotermPlace || ""}</p>
          <p><span className="font-semibold">{t("pc_qty_tolerance")}：</span>{detail.qtyTolerance || "—"}</p>
          <div className="sm:col-span-2">
            <span className="font-semibold">{t("pc_guarantees")}：</span>
            {guaranteeLines.length > 0 ? guaranteeLines.join("；") : "—"}
          </div>
        </div>
      </section>
    </div>
  );
}


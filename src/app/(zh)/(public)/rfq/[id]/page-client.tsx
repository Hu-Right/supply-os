"use client";

/**
 * /rfq/[id] — 采购需求公开详情（新发布域）
 * @module app/(public)/rfq/[id]/page-client
 * @description 读 /api/procurement/projects/[id] 公开视图（非 owner 自动按 F02 分级授权
 *              裁剪；未发布需求一律 404 防猜 ID）。owner 额外看到核验时间线（F04/F05）。
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLocale } from "@/core/i18n";
import { fetchProject, fetchProjectPreview, type ProjectDetail } from "@/features/procurement-demand/api";
import {
  PROJECT_STATUS_BADGE_CLASS,
  resolveProjectDisplayStatus,
} from "@/features/procurement-demand/project-status";
import { ProjectQuestionsPanel } from "@/features/procurement-demand/ProjectQuestionsPanel";

const VERIFY_BADGE: Record<string, string> = {
  pass: "bg-teal-100 text-teal-800",
  pending: "bg-amber-100 text-amber-800",
  need_info: "bg-amber-100 text-amber-800",
  risk: "bg-red-100 text-red-700",
  reject: "bg-red-100 text-red-700",
};

/** 需求核验态文案（zh/en），跟随页面 t2 内联双语模式 */
const VERIFY_TEXT: Record<string, [string, string]> = {
  pass: ["已核验", "Verified"],
  pending: ["待核验", "Pending"],
  need_info: ["需补充", "Info needed"],
  risk: ["存在风险", "At risk"],
  reject: ["未通过", "Rejected"],
};

/** 主体核验态文案（zh/en）；未识别值回退显示原始枚举 */
const BUYER_VERIFY_TEXT: Record<string, [string, string]> = {
  verified: ["主体已核验", "Buyer verified"],
  pending: ["主体待核验", "Buyer pending"],
  rejected: ["主体未通过", "Buyer rejected"],
};
const BUYER_VERIFY_BADGE: Record<string, string> = {
  verified: "bg-teal-100 text-teal-800",
  pending: "bg-amber-100 text-amber-800",
  rejected: "bg-red-100 text-red-700",
};

const GUARANTEE_LABEL_ZH: Record<string, string> = {
  bid_bond: "投标保函",
  performance_bond: "履约保函",
  advance_payment: "预付款保函",
  warranty_deposit: "质保金",
  other: "其他",
};
const GUARANTEE_LABEL_EN: Record<string, string> = {
  bid_bond: "Bid bond",
  performance_bond: "Performance bond",
  advance_payment: "Advance payment guarantee",
  warranty_deposit: "Warranty retention",
  other: "Other",
};
const GUARANTEE_FORM_ZH: Record<string, string> = { bank: "银行保函", insurance: "保险保函", cash: "现金" };
const GUARANTEE_FORM_EN: Record<string, string> = { bank: "bank", insurance: "insurance", cash: "cash" };
const SUPPLIER_TYPE_ZH: Record<string, string> = {
  any: "不限",
  manufacturer_or_agent: "制造商或授权代理",
  manufacturer_only: "仅制造商直投",
};
const SUPPLIER_TYPE_EN: Record<string, string> = {
  any: "Any",
  manufacturer_or_agent: "Manufacturer or authorized agent",
  manufacturer_only: "Manufacturer direct only",
};

const REVIEW_RESULT_LABEL: Record<string, { zh: string; en: string; cls: string }> = {
  pass: { zh: "通过", en: "Pass", cls: "bg-teal-100 text-teal-800" },
  need_info: { zh: "需补充", en: "Need info", cls: "bg-amber-100 text-amber-800" },
  risk: { zh: "存在风险", en: "Risk", cls: "bg-red-100 text-red-700" },
  reject: { zh: "不通过", en: "Rejected", cls: "bg-red-100 text-red-700" },
};

const REVIEW_STAGE_LABEL: Record<string, { zh: string; en: string }> = {
  auto: { zh: "系统自动初审", en: "Automated check" },
  identity: { zh: "主体身份核验", en: "Entity verification" },
  requirement: { zh: "需求真实性核验", en: "Requirement verification" },
  feasibility: { zh: "技术可招标性", en: "Technical feasibility" },
  authorization: { zh: "授权书核验", en: "Authorization verification" },
  fund: { zh: "资金核验", en: "Funding verification" },
};

export function RfqDetailContent({ preview = false }: { preview?: boolean }) {
  const params = useParams<{ id: string }>();
  const { t, locale } = useLocale();
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState("");
  const [previewVersion, setPreviewVersion] = useState<"current" | "submitted">("current");

  useEffect(() => {
    if (!preview || typeof window === "undefined") return;
    setPreviewVersion(new URLSearchParams(window.location.search).get("version") === "submitted" ? "submitted" : "current");
  }, [preview]);

  useEffect(() => {
    if (!params?.id) return;
    let cancelled = false;
    const request = preview
      ? fetchProjectPreview(Number(params.id), previewVersion === "submitted" ? "submitted" : undefined)
      : fetchProject(Number(params.id));
    request
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((err) => { if (!cancelled) setError((err as Error).message); });
    return () => { cancelled = true; };
  }, [params?.id, preview, previewVersion]);

  if (error) return <div className="py-16 text-center text-sm text-secondary-500">{error}</div>;
  if (!detail) return <div className="py-16 text-center text-sm text-secondary-400">…</div>;

  const zh = locale === "zh";
  const t2 = (cn: string, en: string) => (zh ? cn : en);
  const items = detail.items ?? [];
  const reviews = detail.reviews ?? [];
  const displayStatus = resolveProjectDisplayStatus(detail);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      {preview && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="text-sm font-bold text-amber-800">{t2("供应商视角预览", "Supplier preview")}</div>
          <p className="mt-0.5 text-xs text-amber-700">
            {t2("这是供应商将看到的公告页；发布前请确认内容、标包和截止时间。", "This is the notice suppliers will see; check content, lots and deadline before publishing.")}
          </p>
          <div className="mt-2 flex gap-2 text-[11px]">
            <a
              href={`/rfq/${params?.id ?? ""}/preview`}
              className={`rounded-full px-2.5 py-1 font-semibold ${previewVersion === "current" ? "bg-amber-700 text-white" : "bg-white text-amber-700"}`}
            >
              {t2("当前版本", "Current")}
            </a>
            <a
              href={`/rfq/${params?.id ?? ""}/preview?version=submitted`}
              className={`rounded-full px-2.5 py-1 font-semibold ${previewVersion === "submitted" ? "bg-amber-700 text-white" : "bg-white text-amber-700"}`}
            >
              {t2("已提交版本", "Submitted")}
            </a>
            <a href={`/rfq/${params?.id ?? ""}/publish`} className="ml-auto font-semibold text-amber-800 underline">
              {t2("返回编辑", "Back to edit")}
            </a>
          </div>
        </div>
      )}
      <div className="rounded-2xl border border-secondary-200 bg-white p-8 shadow-xs">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <h1 className="text-xl font-extrabold text-secondary-900">{zh ? detail.titleZh : detail.titleEn || detail.titleZh}</h1>
          {displayStatus === "published" && !detail.isOwner && (
            <Link
              href={`/rfq/${detail.id}/quote`}
              className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
            >
              {t("quote_cta")}
            </Link>
          )}
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${PROJECT_STATUS_BADGE_CLASS[displayStatus]}`}>
            {t(`pc_wb_status_${displayStatus}`)}
          </span>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${VERIFY_BADGE[detail.requirementVerify] ?? "bg-secondary-100 text-secondary-600"}`}>
            {t2("需求核验", "Requirement")}: {VERIFY_TEXT[detail.requirementVerify]?.[zh ? 0 : 1] ?? detail.requirementVerify}
          </span>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${BUYER_VERIFY_BADGE[detail.buyerStatus] ?? "bg-secondary-100 text-secondary-600"}`}>
            {BUYER_VERIFY_TEXT[detail.buyerStatus]?.[zh ? 0 : 1] ?? t2("主体核验", "Buyer")}
          </span>
        </div>
        <div className="mt-2 text-xs text-secondary-400">{detail.reference} · v{detail.versionNo} · {detail.buyerOrgName}</div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 text-sm text-secondary-700">
          <div>{t2("采购性质", "Purpose")}: {detail.purpose}</div>
          <div>{t2("需求对象", "Scope")}: {detail.objectTypes.join(" / ")}</div>
          {detail.usageEnv && <div className="sm:col-span-2">{t2("用途及使用环境", "Usage & environment")}: {detail.usageEnv}</div>}
          {detail.certRequirements.length > 0 && (
            <div className="sm:col-span-2">
              <span>{t2("认证要求", "Certification requirements")}:</span>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {detail.certRequirements.map((cert, index) => (
                  <li
                    key={`${cert.code || cert.name}-${index}`}
                    className="rounded-full border border-secondary-200 bg-secondary-50 px-2 py-0.5 text-xs"
                  >
                    {cert.name}
                    {cert.custom ? t2("（自填）", " (custom)") : ""} · {cert.mandatory ? t2("强制", "Required") : t2("加分", "Preferred")}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>{t2("交付地", "Delivery")}: {detail.deliveryCountry} {detail.deliveryCity} {detail.deliveryAddress}</div>
          {detail.batchDelivery && <div>{t2("分批采购/交付", "Batch delivery")}: {detail.batchNote || t2("是", "Yes")}</div>}
          {detail.budgetAmount != null && (
            <div>{t2("预算", "Budget")}: {detail.budgetAmount} {detail.budgetCurrency}</div>
          )}
          {detail.maxPriceAmount != null && (
            <div>{t2("最高限价", "Maximum price")}: {detail.maxPriceAmount} {detail.budgetCurrency}</div>
          )}
          {detail.quoteDeadlineAt && (
            <div>{t2("报价截止", "Quote deadline")}: {new Date(detail.quoteDeadlineAt * 1000).toISOString().slice(0, 10)}</div>
          )}
          {detail.qaDeadlineAt && (
            <div>{t2("答疑截止", "Question deadline")}: {new Date(detail.qaDeadlineAt * 1000).toISOString().slice(0, 10)}</div>
          )}
          {detail.deadlineDate && <div>{t2("最晚交付", "Latest delivery")}: {detail.deadlineDate}</div>}
          {detail.incoterm && <div>Incoterms: {detail.incoterm} {detail.incotermVersion}{detail.incotermPlace ? ` · ${detail.incotermPlace}` : ""}</div>}
          {detail.logisticsNote && <div className="sm:col-span-2">{t2("运输/包装/清关", "Logistics")}: {detail.logisticsNote}</div>}
          {detail.paymentTerms && <div>{t2("付款条件", "Payment")}: {detail.paymentTerms}</div>}
          {detail.installNeeds.length > 0 && <div>{t2("交付服务", "Services")}: {detail.installNeeds.join(" / ")}</div>}
          {detail.guaranteeConfig.length > 0 && (
            <div className="sm:col-span-2">
              <span>{t2("保函/质保金", "Guarantees")}:</span>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {detail.guaranteeConfig.map((item, index) => (
                  <li
                    key={`${item.type}-${index}`}
                    className="rounded-full border border-secondary-200 bg-secondary-50 px-2 py-0.5 text-xs"
                  >
                    {item.type === "other" && item.otherName ? item.otherName : t2(GUARANTEE_LABEL_ZH[item.type] ?? item.type, GUARANTEE_LABEL_EN[item.type] ?? item.type)}
                    {" · "}{t2(GUARANTEE_FORM_ZH[item.form], GUARANTEE_FORM_EN[item.form])}
                    {" · "}{item.value != null ? `${item.value}${item.basis === "percent" ? "%" : ""}` : t2("未填", "not set")}
                    {item.note ? ` · ${item.note}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {detail.supplierType && detail.supplierType !== "any" && (
            <div>{t2("供应商类型要求", "Supplier type")}: {t2(SUPPLIER_TYPE_ZH[detail.supplierType] ?? detail.supplierType, SUPPLIER_TYPE_EN[detail.supplierType] ?? detail.supplierType)}</div>
          )}
          {detail.supplierQuals && <div>{t2("资质/业绩要求", "Qualification")}: {detail.supplierQuals}</div>}
          {detail.supplierConfirmDate && <div>{t2("预计确定供应商", "Expected award")}: {detail.supplierConfirmDate}</div>}
          {detail.contractDate && <div>{t2("预计签约", "Expected contract")}: {detail.contractDate}</div>}
          {detail.otherNotes && (
            <div className="whitespace-pre-line sm:col-span-2">{t2("其他补充事宜", "Other supplementary matters")}: {detail.otherNotes}</div>
          )}
        </div>

        {detail.background && (
          <div className="mt-6">
            <h2 className="text-sm font-bold text-secondary-900">{t2("项目背景", "Background")}</h2>
            <p className="mt-1 whitespace-pre-line text-sm text-secondary-700">{detail.background}</p>
          </div>
        )}

        {(detail.amendments ?? []).length > 0 && (
          <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
            <h2 className="text-sm font-bold text-secondary-900">{t2("补遗 / 更正公告", "Addenda / corrections")}</h2>
            <div className="mt-2 grid gap-2">
              {(detail.amendments ?? []).map((a) => {
                const deadlineChanged = a.kind === "deadline_extended";
                return (
                  <div key={a.id} className="rounded-lg border border-amber-200 bg-white p-3 text-sm text-secondary-700">
                    <div className="flex flex-wrap items-center gap-2">
                      {a.noticeVersion != null && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">v{a.noticeVersion}</span>
                      )}
                      <b className="text-secondary-900">
                        {deadlineChanged ? t2("报价截止时间延长", "Quote deadline extended") : a.title}
                      </b>
                    </div>
                    {deadlineChanged && a.newDeadlineAt != null ? (
                      <p className="mt-1 text-xs text-secondary-600">
                        {new Date((a.oldDeadlineAt ?? 0) * 1000).toLocaleString()} → {new Date(a.newDeadlineAt * 1000).toLocaleString()}
                      </p>
                    ) : (
                      <p className="mt-1 whitespace-pre-line text-xs text-secondary-600">{a.body}</p>
                    )}
                    {a.reason && <p className="mt-1 text-xs text-secondary-500">{a.reason}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-6">
          <ProjectQuestionsPanel
            projectId={detail.id}
            mode="public"
            questions={detail.questions ?? []}
            projectStatus={detail.status}
            deadlineAt={detail.quoteDeadlineAt}
          />
        </div>

        {(detail.attachments ?? []).length > 0 && (
          <div className="mt-6">
            <h2 className="text-sm font-bold text-secondary-900">{t2("采购文件", "Procurement documents")}</h2>
            <p className="mt-1 text-xs text-secondary-500">{t("pc_public_list_note")}</p>
            <ul className="mt-2 divide-y divide-secondary-100 rounded-lg border border-secondary-200 px-3">
              {[...(detail.attachments ?? [])]
                .sort((a, b) => Number(b.kind === "purchase_list") - Number(a.kind === "purchase_list"))
                .map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <a href={a.fileUrl} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 hover:underline">
                    {a.filename}
                  </a>
                  <span className="rounded bg-secondary-100 px-1.5 py-0.5 text-[11px] text-secondary-500">
                    {t(`pc_attach_${a.kind}`)}
                  </span>
                  {a.lotNo && <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[11px] text-teal-700">{a.lotNo}</span>}
                </li>
                ))}
            </ul>
          </div>
        )}

        {items.length > 0 && (
          <details className="mt-6 rounded-lg border border-secondary-200 bg-white px-3 py-2">
            <summary className="cursor-pointer text-sm font-semibold text-secondary-700">
              {t("pc_public_items_toggle", { count: items.length })}
            </summary>
            <div className="mt-2 grid gap-2">
              {items.map((it) => (
                <div key={it.id} className="rounded-lg border border-secondary-200 p-3 text-sm text-secondary-700">
                  {it.lineNo}. {zh ? it.nameZh : it.nameEn || it.nameZh}
                  {it.spec ? `（${it.spec}）` : ""} × {it.quantity ?? "-"} {it.qtyUnit}
                  {it.alternativesAllowed && <span className="ml-2 text-xs text-secondary-400">{t2("允许同等/替代", "alternatives allowed")}</span>}
                </div>
              ))}
            </div>
          </details>
        )}

        {/* 采购方本人：核验时间线（F04 自动初审 + F05 人工核验留痕） */}
        {detail.isOwner && reviews.length > 0 && (
          <div className="mt-6 rounded-xl border border-secondary-200 bg-secondary-50/50 p-4">
            <h2 className="text-sm font-bold text-secondary-900">{t2("核验记录", "Verification history")}</h2>
            <div className="mt-2 grid gap-2">
              {reviews.map((r) => {
                const res = REVIEW_RESULT_LABEL[r.result] ?? { zh: r.result, en: r.result, cls: "bg-secondary-100" };
                return (
                  <div key={r.id} className="flex items-start justify-between gap-3 rounded-lg bg-white px-3 py-2 text-xs">
                    <div>
                      <div className="font-semibold text-secondary-700">
                        {REVIEW_STAGE_LABEL[r.stage]?.[zh ? "zh" : "en"] ?? r.stage} · v{r.versionNo}
                      </div>
                      {r.note && <div className="mt-1 text-secondary-500">{r.note}</div>}
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 font-semibold ${res.cls}`}>{zh ? res.zh : res.en}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PageClient() {
  return <RfqDetailContent />;
}

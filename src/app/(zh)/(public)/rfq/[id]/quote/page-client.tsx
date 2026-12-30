"use client";

/**
 * 供应商报价页（仅平台自发布 RFQ）
 *
 * @module app/(public)/rfq/[id]/quote/page-client
 * @description 选择标包 → 填报价 → 商务条款 → 附件 → 保存/提交。
 *              复用 responses 后端：草稿、密封、回执、撤回。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@/core/auth";
import { emitAppEvent } from "@/core/events";
import { useLocale } from "@/core/i18n";
import { Button, Select } from "@/shared/ui";
import { FileDropzone } from "@/features/procurement-demand/FileDropzone";
import { PROCUREMENT_CURRENCIES } from "@/shared/constants/procurement-currencies";
import {
  isSupplierTypeDeclaration,
  SUPPLIER_TYPE_DECLARATIONS,
} from "@/shared/constants/procurement-supplier-type";
import { fetchProject, type ProjectDetail } from "@/features/procurement-demand/api";
import { resolveProjectDisplayStatus } from "@/features/procurement-demand/project-status";
import { ProjectQuestionsPanel } from "@/features/procurement-demand/ProjectQuestionsPanel";
import { ContractPanel } from "@/features/procurement-demand/ContractPanel";
import {
  createQuoteDraft,
  patchQuoteDraft,
  submitQuote,
  uploadQuoteFile,
  withdrawQuote,
  fetchMyQuoteForProject,
  fetchMyAwardResult,
  fetchQualificationCheck,
  type QuoteDetail,
  type QuoteResponse,
  type MyAwardResult,
} from "@/features/procurement-demand/quote-api";

type ItemDraft = {
  unitPrice: string;
  leadTimeDays: string;
  brandModel: string;
  remark: string;
};

const NONE_LOT = "__none__";

export default function RfqQuotePageClient() {
  const params = useParams<{ id: string }>();
  const { authUser, authReady } = useAuth();
  const { t } = useLocale();
  const projectId = Number(params?.id);

  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [response, setResponse] = useState<QuoteResponse | null>(null);
  const [items, setItems] = useState<Record<number, ItemDraft>>({});
  const [totalPrice, setTotalPrice] = useState("");
  const [selectedLots, setSelectedLots] = useState<Set<string>>(new Set());
  const [currency, setCurrency] = useState("CNY");
  const [incoterm, setIncoterm] = useState("");
  const [incotermPlace, setIncotermPlace] = useState("");
  const [validityDays, setValidityDays] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState("");
  const [taxIncluded, setTaxIncluded] = useState(false);
  const [remark, setRemark] = useState("");
  const [supplierTypeDeclaration, setSupplierTypeDeclaration] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ receiptNo: string; receiptHash: string; submittedAt: number } | null>(null);
  const [closedQuote, setClosedQuote] = useState<QuoteDetail | null>(null);
  const [closedAward, setClosedAward] = useState<MyAwardResult | null>(null);
  const [closedLoading, setClosedLoading] = useState(true);
  const [profileGate, setProfileGate] = useState(false);
  const [missingCertNames, setMissingCertNames] = useState<string[]>([]);
  const startedRef = useRef(false);
  const displayStatus = detail ? resolveProjectDisplayStatus(detail) : null;
  const noticeHref = detail?.noticeId ? `/procurement/notice/${detail.noticeId}/detail` : "/settings/quotes";

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    fetchProject(projectId)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((err) => { if (!cancelled) setError((err as Error).message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [projectId]);

  // 项目已截止/已定标后仍让参与供应商查看自己的回执与授标结果；此时不能创建新草稿。
  useEffect(() => {
    if (!authReady || !authUser || !detail || displayStatus === "published") return;
    let cancelled = false;
    setClosedLoading(true);
    fetchMyQuoteForProject(projectId)
      .then(async (quote) => {
        if (cancelled) return;
        setClosedQuote(quote);
        if (quote) {
          const award = await fetchMyAwardResult(projectId).catch(() => null);
          if (!cancelled) setClosedAward(award);
        }
      })
      .catch((err) => { if (!cancelled) setError((err as Error).message || t("pc_err_generic")); })
      .finally(() => { if (!cancelled) setClosedLoading(false); });
    return () => { cancelled = true; };
  }, [authReady, authUser, detail, displayStatus, projectId, t]);

  useEffect(() => {
    if (!authReady || !authUser || !detail || displayStatus !== "published") return;
    let cancelled = false;
    fetchQualificationCheck(projectId)
      .then((result) => {
        if (!cancelled) setMissingCertNames(result.missingCertNames);
      })
      .catch(() => {
        // 自检提示失败不阻断报价页；正式提交仍由服务端强制校验。
      });
    return () => { cancelled = true; };
  }, [authReady, authUser, detail, displayStatus, projectId]);

  const lotKeys = useMemo(() => {
    const keys = (detail?.lots ?? []).map((lot) => String(lot.id ?? lot.lotNo));
    if (detail?.items.some((it) => it.lotId == null)) keys.push(NONE_LOT);
    return keys;
  }, [detail]);

  const lots = useMemo(() => {
    const real = (detail?.lots ?? []).map((lot) => ({
      key: String(lot.id ?? lot.lotNo),
      lotNo: lot.lotNo,
      title: lot.title || lot.lotNo,
      id: lot.id,
    }));
    if (detail?.items.some((it) => it.lotId == null)) {
      real.push({ key: NONE_LOT, lotNo: "—", title: t("pc_unassigned_items"), id: null });
    }
    return real;
  }, [detail, t]);

  useEffect(() => {
    if (!authReady || !authUser || !detail || startedRef.current) return;
    if (displayStatus !== "published") return;
    startedRef.current = true;
    createQuoteDraft(projectId)
      .then((d: QuoteDetail) => {
        setResponse(d.response);
        setCurrency(d.response.currency || "CNY");
        setIncoterm(d.response.incoterm ?? detail.incoterm ?? "");
        setIncotermPlace(d.response.incotermPlace ?? detail.incotermPlace ?? "");
        setValidityDays(d.response.validityDays == null ? "" : String(d.response.validityDays));
        setLeadTimeDays(d.response.leadTimeDays == null ? "" : String(d.response.leadTimeDays));
        setTaxIncluded(Boolean(d.response.taxIncluded));
        setRemark(d.response.remark ?? "");
        setSupplierTypeDeclaration(d.response.supplierTypeDeclaration ?? "");
        const byItem: Record<number, ItemDraft> = {};
        for (const it of d.items) {
          if (it.itemId == null) {
            setTotalPrice(it.unitPrice == null ? "" : String(it.unitPrice));
            continue;
          }
          byItem[it.itemId] = {
            unitPrice: it.unitPrice == null ? "" : String(it.unitPrice),
            leadTimeDays: it.leadTimeDays == null ? "" : String(it.leadTimeDays),
            brandModel: it.brandModel ?? "",
            remark: it.remark ?? "",
          };
        }
        setItems(byItem);
        const selected = d.items.length > 0
          ? new Set(d.items.map((it) => it.lotId == null ? NONE_LOT : String(it.lotId)))
          : new Set(lotKeys);
        setSelectedLots(selected);
        if (d.response.status === "submitted" && d.response.receiptNo && d.response.receiptHash) {
          setReceipt({
            receiptNo: d.response.receiptNo,
            receiptHash: d.response.receiptHash,
            submittedAt: d.response.submittedAt ?? 0,
          });
        }
      })
      .catch((err) => {
        const message = (err as Error).message || t("pc_err_generic");
        setError(message);
        if (message.includes("企业") || message.includes("绑定")) setProfileGate(true);
      });
  }, [authReady, authUser, detail, displayStatus, projectId, lotKeys, t]);

  const rows = useMemo(() => {
    if (!detail) return [];
    return detail.items.filter((it) => {
      const key = it.lotId == null ? NONE_LOT : String(it.lotId);
      return selectedLots.has(key);
    });
  }, [detail, selectedLots]);

  const totalMode = Boolean(detail && detail.items.length === 0);

  const total = useMemo(() => {
    if (totalMode) {
      const price = Number(totalPrice);
      return Number.isFinite(price) && price > 0 ? price : 0;
    }
    return rows.reduce((sum, it) => {
      const price = Number(items[it.id]?.unitPrice);
      const qty = Number(it.quantity);
      return sum + (Number.isFinite(price) && Number.isFinite(qty) ? price * qty : 0);
    }, 0);
  }, [rows, items, totalMode, totalPrice]);
  const maxPrice = detail?.maxPriceAmount ?? null;
  const exceedsMaxPrice = maxPrice != null && maxPrice > 0 && total > maxPrice;

  const draft = (it: ProjectDetail["items"][number]): ItemDraft => items[it.id] ?? {
    unitPrice: "",
    leadTimeDays: "",
    brandModel: "",
    remark: "",
  };

  const patchItem = (itemId: number, patch: Partial<ItemDraft>) =>
    setItems((prev) => ({ ...prev, [itemId]: { ...(prev[itemId] ?? { unitPrice: "", leadTimeDays: "", brandModel: "", remark: "" }), ...patch } }));

  const save = async (): Promise<QuoteResponse | null> => {
    if (!response) return null;
    setSaving(true);
    setError("");
    try {
      const payloadItems = totalMode
        ? (totalPrice.trim()
          ? [{
              itemId: null,
              lotId: null,
              unitPrice: totalPrice.trim(),
              quantity: "1",
              uom: "项",
              leadTimeDays: leadTimeDays ? Number(leadTimeDays) : null,
              brandModel: null,
              remark: null,
            }]
          : [])
        : rows
          .filter((it) => draft(it).unitPrice.trim() !== "")
          .map((it) => ({
            itemId: it.id,
            lotId: it.lotId,
            unitPrice: draft(it).unitPrice.trim(),
            quantity: it.quantity == null ? "" : String(it.quantity),
            uom: it.qtyUnit,
            leadTimeDays: draft(it).leadTimeDays ? Number(draft(it).leadTimeDays) : null,
            brandModel: draft(it).brandModel.trim() || null,
            remark: draft(it).remark.trim() || null,
          }));
      const result = await patchQuoteDraft(response.id, {
        currency,
        incoterm: incoterm.trim() || null,
        incotermPlace: incotermPlace.trim() || null,
        validityDays: validityDays ? Number(validityDays) : null,
        leadTimeDays: leadTimeDays ? Number(leadTimeDays) : null,
        taxIncluded,
        remark: remark.trim() || null,
        supplierTypeDeclaration: isSupplierTypeDeclaration(supplierTypeDeclaration)
          ? supplierTypeDeclaration
          : null,
        items: payloadItems,
      });
      for (const file of files) {
        await uploadQuoteFile(response.id, file, "technical", "attachment");
      }
      setFiles([]);
      const next = { ...response, status: result.status };
      setResponse(next);
      return next;
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const submit = async () => {
    if (!detail) return;
    if (!totalMode && selectedLots.size === 0) {
      setError(t("quote_no_lots"));
      return;
    }
    if (totalMode ? !totalPrice.trim() : rows.every((it) => !draft(it).unitPrice.trim())) {
      setError(t("quote_need_price"));
      return;
    }
    if (
      detail.supplierType
      && detail.supplierType !== "any"
      && !supplierTypeDeclaration
    ) {
      setError(t("quote_supplier_type_required_error"));
      return;
    }
    const saved = await save();
    if (!saved) return;
    setSaving(true);
    try {
      const result = await submitQuote(saved.id);
      setReceipt(result);
      setResponse((prev) => prev ? { ...prev, status: result.status, receiptNo: result.receiptNo, receiptHash: result.receiptHash, submittedAt: result.submittedAt } : prev);
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setSaving(false);
    }
  };

  const withdraw = async () => {
    if (!response) return;
    setSaving(true);
    try {
      await withdrawQuote(response.id);
      setReceipt(null);
      setResponse((prev) => prev ? { ...prev, status: "withdrawn", receiptNo: null, receiptHash: null, submittedAt: null } : prev);
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="py-16 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;
  if (!authReady) return <div className="py-16 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;

  if (!authUser) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-lg font-bold text-secondary-900">{t("quote_login")}</h1>
        <Button type="button" className="mt-4" onClick={() => emitAppEvent("supply-os:require-login")}>
          {t("authLoginTab")}
        </Button>
      </div>
    );
  }

  if (profileGate) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-lg font-bold text-secondary-900">{t("quote_profile_required")}</h1>
        <Link href="/settings/enterprise" className="mt-4 inline-block text-sm font-semibold text-teal-700 underline">
          {t("quote_go_profile")}
        </Link>
      </div>
    );
  }

  if (!detail) {
    return <div className="mx-auto max-w-xl px-4 py-16 text-center text-sm text-secondary-500">{error || t("pc_load_failed")}</div>;
  }

  if (displayStatus !== "published") {
    if (closedLoading) {
      return <div className="py-16 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;
    }
    if (closedQuote) {
      const r = closedQuote.response;
      const statusKey = r.status === "awarded" ? "quote_my_awarded"
        : r.status === "not_awarded" ? "quote_my_not_awarded"
          : r.status === "withdrawn" ? "quote_my_withdrawn"
            : r.status === "disqualified" ? "quote_compliance_fail"
              : r.status === "draft" ? "quote_my_draft" : "quote_my_submitted";
      return (
        <div className="mx-auto max-w-3xl px-4 py-8">
          <Link href={noticeHref} className="text-xs font-semibold text-teal-700 hover:underline">{t("quote_back")}</Link>
          <h1 className="mt-1 text-xl font-extrabold text-secondary-900">{t("settingsMyQuotes")}</h1>
          <p className="mt-0.5 text-xs text-secondary-500">{detail.titleZh || detail.titleEn} · {detail.reference}</p>
          <div className="mt-4 rounded-xl border border-secondary-200 bg-white p-5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-full bg-secondary-100 px-2.5 py-1 text-xs font-semibold text-secondary-700">
                {t(statusKey)}
              </span>
              <span className="text-sm text-secondary-700">{t("quote_my_total")}: <b className="text-secondary-900">{closedQuote.total} {r.currency}</b></span>
            </div>
            {(r.receiptNo || r.receiptHash) && (
              <dl className="mt-4 grid gap-1 text-xs text-secondary-500">
                {r.receiptNo && <div><dt className="inline font-semibold">{t("quote_receipt_no")}: </dt><dd className="inline break-all">{r.receiptNo}</dd></div>}
                {r.receiptHash && <div><dt className="inline font-semibold">Hash: </dt><dd className="inline break-all">{r.receiptHash}</dd></div>}
              </dl>
            )}
            <p className="mt-3 text-xs text-secondary-400">{t("quote_closed")}</p>
          </div>

          {closedAward && (
            <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50 p-5">
              <h2 className="text-sm font-bold text-teal-900">{t("quote_award_result")}</h2>
              {closedAward.kind === "single" ? (
                <div className="mt-3 grid gap-1 text-sm text-teal-900">
                  <div className="font-semibold">{closedAward.award.company}</div>
                  <div>{closedAward.award.amount} {closedAward.award.currency}</div>
                  <div className="text-xs text-teal-800">{closedAward.award.reason}</div>
                </div>
              ) : (
                <div className="mt-3 grid gap-2">
                  {closedAward.awards.map((item) => (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-teal-900">
                      <span className="font-semibold">{item.lotNo} · {item.lotTitle}</span>
                      <span>{item.company}</span>
                      <b>{item.amount} {item.currency}</b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {closedAward && (
            <div className="mt-4">
              <Link
                href={`/rfq/${projectId}/result`}
                className="text-sm font-semibold text-teal-700 underline"
              >
                {t("awardPublicView")}
              </Link>
            </div>
          )}

          {detail.status === "closed"
            && detail.closeReason === "awarded"
            && closedQuote.response.status === "awarded" && (
              <div className="mt-4">
                <ContractPanel projectId={projectId} mode="supplier" />
              </div>
            )}

          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/settings/quotes" className="rounded-lg border border-teal-300 px-4 py-2 text-sm font-semibold text-teal-800">
              {t("settingsMyQuotes")}
            </Link>
            <Link href={noticeHref} className="rounded-lg border border-secondary-300 px-4 py-2 text-sm font-semibold text-secondary-600">
              {t("quote_back")}
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-lg font-bold text-secondary-900">{t("quote_closed")}</h1>
        <Link href={noticeHref} className="mt-4 inline-block text-sm font-semibold text-teal-700 underline">
          {t("quote_back")}
        </Link>
      </div>
    );
  }

  if (receipt) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div className="rounded-xl border border-teal-200 bg-teal-50 p-6">
          <h1 className="text-lg font-extrabold text-teal-900">{t("quote_submitted")}</h1>
          <dl className="mt-4 grid gap-2 text-sm text-teal-900">
            <div><dt className="font-semibold">{t("quote_receipt_no")}</dt><dd className="break-all">{receipt.receiptNo}</dd></div>
            <div><dt className="font-semibold">Hash</dt><dd className="break-all text-xs">{receipt.receiptHash}</dd></div>
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void withdraw()} disabled={saving}>{t("quote_withdraw")}</Button>
            <Link href={noticeHref} className="rounded-lg border border-teal-300 px-4 py-2 text-sm font-semibold text-teal-800">
              {t("quote_back")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={noticeHref} className="text-xs font-semibold text-teal-700 hover:underline">{t("quote_back")}</Link>
          <h1 className="mt-1 text-xl font-extrabold text-secondary-900">{detail.titleZh || detail.titleEn}</h1>
          <p className="mt-0.5 text-xs text-secondary-500">
            {detail.reference} · {t(`pc_method_${detail.method}`)} · {t("pc_quoteDeadline")} {detail.quoteDeadlineAt ? new Date(detail.quoteDeadlineAt * 1000).toISOString().slice(0, 10) : "—"}
          </p>
        </div>
        <Link href="/settings/enterprise" className="text-xs font-semibold text-secondary-500 hover:text-teal-700">
          {t("pc_buyer_org")}: {authUser.nickname || authUser.email || ""}
        </Link>
      </div>

      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      {missingCertNames.length > 0 && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {t("quote_cert_missing_warning", { names: missingCertNames.join("、") })}{" "}
          <Link href="/settings/enterprise" className="font-semibold underline">
            {t("quote_cert_go_profile")}
          </Link>
        </div>
      )}

      <div className="mb-4">
        <ProjectQuestionsPanel
          projectId={detail.id}
          mode="supplier"
          questions={detail.questions ?? []}
          projectStatus={detail.status}
          deadlineAt={detail.quoteDeadlineAt}
          askDeadlineAt={detail.qaDeadlineAt ?? detail.quoteDeadlineAt}
        />
      </div>

      {!totalMode && (
      <section className="mb-4 rounded-xl border border-secondary-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-secondary-800">{t("quote_choose_lots")}</h2>
            <p className="mt-0.5 text-xs text-secondary-400">{t("quote_lots_hint")}</p>
          </div>
          <button type="button" className="text-xs font-semibold text-teal-700" onClick={() => setSelectedLots(new Set(lotKeys))}>
            {t("quote_select_all")}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {lots.map((lot) => {
            const checked = selectedLots.has(lot.key);
            return (
              <label key={lot.key} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs ${checked ? "border-teal-500 bg-teal-50" : "border-secondary-200"}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => setSelectedLots((prev) => {
                    const next = new Set(prev);
                    if (next.has(lot.key)) next.delete(lot.key); else next.add(lot.key);
                    return next;
                  })}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-bold text-secondary-800">{lot.lotNo} · {lot.title}</span>
                  <span className="text-secondary-400">{t("pc_lot_preview_items", { count: detail.items.filter((it) => (it.lotId == null ? NONE_LOT : String(it.lotId)) === lot.key).length })}</span>
                </span>
              </label>
            );
          })}
        </div>
      </section>
      )}

      {totalMode ? (
        <section className="mb-4 rounded-xl border border-secondary-200 bg-white p-4">
          <h2 className="text-sm font-bold text-secondary-800">{t("quote_total_mode_title")}</h2>
          <p className="mt-1 text-xs text-secondary-500">{t("quote_total_mode_hint")}</p>
          <label className="mt-4 grid max-w-sm gap-1 text-xs font-semibold text-secondary-600">
            {t("quote_total_price")}
            <input
              value={totalPrice}
              onChange={(e) => setTotalPrice(e.target.value)}
              inputMode="decimal"
              placeholder={t("quote_price_ph")}
              className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none"
            />
          </label>
        </section>
      ) : (
      <section className="mb-4 rounded-xl border border-secondary-200 bg-white">
        <div className="border-b border-secondary-100 px-4 py-2.5 text-sm font-bold text-secondary-800">{t("quote_items")}</div>
        <div className="overflow-x-auto">
          <div className="min-w-[760px]">
            <div className="grid grid-cols-[1.2fr_1.4fr_70px_70px_100px_80px_120px] gap-2 bg-secondary-50 px-4 py-2 text-[11px] font-semibold text-secondary-500">
              <span>{t("pc_item_name")}</span><span>{t("pc_item_spec")}</span><span>{t("pc_item_qty")}</span><span>{t("pc_item_unit")}</span><span>{t("quote_unit_price")}</span><span>{t("quote_lead_time")}</span><span>{t("quote_brand")}</span>
            </div>
            <div className="divide-y divide-secondary-100">
              {rows.map((it) => (
                <div key={it.id} className="grid grid-cols-[1.2fr_1.4fr_70px_70px_100px_80px_120px] items-center gap-2 px-4 py-2 text-sm">
                  <span className="text-secondary-800">{it.nameZh}</span>
                  <span className="text-xs text-secondary-500">{it.spec || "—"}</span>
                  <span className="text-xs text-secondary-600">{it.quantity ?? "—"} {it.qtyUnit}</span>
                  <span className="text-xs text-secondary-400">{it.qtyUnit}</span>
                  <input value={draft(it).unitPrice} onChange={(e) => patchItem(it.id, { unitPrice: e.target.value })} inputMode="decimal" placeholder={t("quote_price_ph")} className="rounded border border-secondary-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
                  <input value={draft(it).leadTimeDays} onChange={(e) => patchItem(it.id, { leadTimeDays: e.target.value })} inputMode="numeric" className="rounded border border-secondary-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
                  <input value={draft(it).brandModel} onChange={(e) => patchItem(it.id, { brandModel: e.target.value })} className="rounded border border-secondary-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
                </div>
              ))}
            </div>
          </div>
        </div>
        {rows.length === 0 && <div className="px-4 py-8 text-center text-sm text-secondary-400">{t("quote_no_lots")}</div>}
      </section>
      )}

      <section className="mb-4 grid gap-3 rounded-xl border border-secondary-200 bg-white p-4">
        <h2 className="text-sm font-bold text-secondary-800">{t("quote_terms")}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-xs font-semibold text-secondary-600">{t("pc_currency")}
            <Select value={currency} onChange={(e) => setCurrency(e.target.value)} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none">
              {PROCUREMENT_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-secondary-600">{t("pc_incoterm")}
            <input value={incoterm} onChange={(e) => setIncoterm(e.target.value)} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-secondary-600">{t("pc_incotermPlace")}
            <input value={incotermPlace} onChange={(e) => setIncotermPlace(e.target.value)} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-secondary-600">{t("quote_validity")}
            <input value={validityDays} onChange={(e) => setValidityDays(e.target.value)} inputMode="numeric" className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-secondary-600">{t("quote_lead_time")}
            <input value={leadTimeDays} onChange={(e) => setLeadTimeDays(e.target.value)} inputMode="numeric" className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
          </label>
          <label className="flex items-center gap-2 self-end text-sm text-secondary-700">
            <input type="checkbox" checked={taxIncluded} onChange={(e) => setTaxIncluded(e.target.checked)} /> {t("quote_tax_included")}
          </label>
        </div>
        {detail.supplierType && detail.supplierType !== "any" && (
          <label className="grid max-w-sm gap-1 text-xs font-semibold text-secondary-600">
            {t("quote_supplier_type_required", {
              type: t(`pc_supplier_type_${detail.supplierType}`),
            })}
            <Select
              value={supplierTypeDeclaration}
              onChange={(e) => setSupplierTypeDeclaration(e.target.value)}
              className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none"
            >
              <option value="">{t("quote_supplier_type_select_ph")}</option>
              {SUPPLIER_TYPE_DECLARATIONS.map((code) => (
                <option key={code} value={code}>{t(`quote_supplier_type_${code}`)}</option>
              ))}
            </Select>
          </label>
        )}
        <label className="grid gap-1 text-xs font-semibold text-secondary-600">{t("quote_note")}
          <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={2} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15 focus:outline-none" />
        </label>
      </section>

      <section className="mb-4 rounded-xl border border-secondary-200 bg-white p-4">
        <h2 className="text-sm font-bold text-secondary-800">{t("quote_files")}</h2>
        <FileDropzone accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.zip" maxSizeBytes={20 * 1024 * 1024} multiple files={files} onFilesChange={setFiles} onReject={(r: "size" | "type") => setError(r === "size" ? t("pc_fz_err_size") : t("pc_fz_err_type"))} />
      </section>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-secondary-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="grid gap-1">
          <div className="text-sm font-bold text-secondary-800">
            {t("quote_total")}: {total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currency}
          </div>
          {maxPrice != null && maxPrice > 0 && (
            <div className={`text-xs ${exceedsMaxPrice ? "font-semibold text-rose-700" : "text-secondary-500"}`}>
              {exceedsMaxPrice
                ? t("quote_max_price_exceeded")
                : t("quote_max_price_info", { amount: maxPrice.toLocaleString("en-US"), currency })}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => void save()}>
            {saving ? t("pc_submitting") : t("pc_save_draft")}
          </Button>
          <Button type="button" disabled={saving || (totalMode ? !totalPrice.trim() : rows.length === 0) || exceedsMaxPrice} onClick={() => void submit()}>
            {saving ? t("pc_submitting") : t("quote_submit")}
          </Button>
        </div>
      </div>
    </div>
  );
}

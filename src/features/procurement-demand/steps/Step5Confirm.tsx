"use client";

 

"use client";

/**
 * RFQ 发布向导的渲染层（六步 JSX）
 *
 * @module features/procurement-demand/WizardSteps
 * @description 从 ProcurementWizard 拆出：步骤条、工具条、六个步骤与底部操作。
 *              状态全部通过 scope（useWizardScope 的返回值）读取，不持有本地状态。
 */
/* eslint-disable @typescript-eslint/no-unused-vars -- 按整包解构控制器；未用字段是 scope 契约的一部分 */
"use client";
import { FieldHintTooltip, SearchableSelect, Select } from "@/shared/ui";

/**
 * 采购需求发布向导（全案 F02 六页结构）
 * @module features/procurement-demand/ProcurementWizard
 *
 * @description 六页：①基础信息 ②需求对象与用途 ③技术规格与明细 ④数量与预算
 *              ⑤交付与商务 ⑥供应商要求与合规授权。
 *              能力：
 *              · 自动保存草稿（1.5s 防抖；新建时首次有内容即建单）
 *              · 上传 Excel 产品清单（服务端解析，前端确认后并入明细）
 *              · 上传需求 PDF 提取字段（规则抽取 + 逐项勾选确认后才写入）
 *              提交语义 = 「确认最终版本」（流程第 3 步）：冻结快照+版本+1，
 *              成功后跳授权书签署页（第 4/5 步）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/core/i18n";
import { fetchCommodityTreeChildren, type CommodityTreeOption } from "@/core/api/commodityTree";
import { treeOptionLabel } from "@/shared/utils/tree-option-label";
import { FlowStepper } from "../FlowStepper";
import { useWizardAutosave } from "../use-wizard-autosave";
import { useWizardSubmit } from "../use-wizard-submit";
import { FileDropzone } from "../FileDropzone";
import { CertRequirementsEditor } from "../CertRequirementsEditor";
import { GuaranteeEditor } from "../GuaranteeEditor";
import {
  parseGuarantees,
} from "@/shared/constants/guarantees";
import {
  parseCertRequirements,
} from "@/shared/constants/procurement-cert-requirements";
import {
  PROCUREMENT_CURRENCIES,
} from "@/shared/constants/procurement-currencies";
import {
  countryOptions,
  guessCountryCode,
} from "@/shared/constants/countries";
import {
  INCOTERM_VERSIONS,
  incotermsForVersion,
  migrateIncoterm,
} from "@/shared/constants/incoterms";
import {
  AWARD_METHOD_BY_METHOD,
  PROCUREMENT_METHOD_AVAILABLE,
  SEALED_BY_METHOD,
} from "@/shared/constants/procurement";
import {
  recommendMethodV2,
  type MethodAdvisorCycle,
  type MethodAdvisorEvalMode,
  type MethodSpecClarity,
} from "@/shared/utils/procurement-method";
import {
  fetchProject,
  parseProductListFile,
  type ProjectDetail,
} from "../api";

import {
  ATTACHMENT_KINDS,
  COMPLIANCE_OPTIONS,
  CONTACT_DISCLOSURE,
  DEFAULT_FORM,
  EMPTY_ITEM,
  INSTALL_NEEDS,
  METHOD_OPTIONS,
  OBJECT_OPTIONS,
  PAYMENT_PRESET_KEYS,
  PURPOSE_OPTIONS,
  type FormState,
  type ItemRow,
} from "../wizard-model";


import type { WizardScope } from "../use-wizard-scope";
import { resolveLotAward, resolveLotDelivery, resolveLotQualification } from "../lot-inheritance";

export function Step5Confirm({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, lotMeta, files, setFiles, attachKind, setAttachKind, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

  const filledItems = items.filter((it) => it.nameZh.trim());
  const lotNos = [...new Set(filledItems.map((it) => it.lotNo.trim()).filter(Boolean))];
  const unassignedCount = lotNos.length > 0 ? filledItems.filter((it) => !it.lotNo.trim()).length : 0;
  const lotRows = lotNos.map((no) => {
    const rows = filledItems.filter((it) => it.lotNo.trim() === no);
    const qty = rows.reduce((sum, it) => {
      const n = Number(String(it.quantity).replace(/[,，\s]/g, ""));
      return sum + (Number.isFinite(n) ? n : 0);
    }, 0);
    return {
      no,
      title: lotMeta[no]?.title?.trim() || "",
      scopeNote: lotMeta[no]?.scopeNote?.trim() || "",
      qualification: resolveLotQualification(lotMeta[no], form),
      delivery: resolveLotDelivery(lotMeta[no], form),
      award: resolveLotAward(lotMeta[no], form),
      count: rows.length,
      qty,
    };
  });
  const missingQty = filledItems.filter((it) => {
    const raw = String(it.quantity).trim();
    return !raw || !Number.isFinite(Number(raw.replace(/[,，\s]/g, "")));
  }).length;
  const missingSpec = filledItems.filter((it) => !it.spec.trim()).length;

  return (
        <div className="grid gap-4">
          {lotNos.length > 0 && (
            <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-teal-800">{t("pc_lot_preview_title")}</div>
                <span className="text-xs font-semibold text-teal-700">
                  {t("pc_lot_preview_summary", { lots: lotNos.length, items: filledItems.length })}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-teal-700">{t("pc_lot_preview_hint")}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-teal-600">{t("pc_lot_effective_hint")}</p>
              {unassignedCount > 0 && (
                <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                  {t("pc_lot_preview_unassigned", { count: unassignedCount })}
                </p>
              )}
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {lotRows.map((lot) => (
                  <div key={lot.no} className="rounded-lg border border-teal-100 bg-white p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{lot.no}</span>
                      <span className={`text-sm font-bold ${lot.title ? "text-secondary-800" : "text-rose-600"}`}>
                        {lot.title || t("pc_lot_preview_unnamed")}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-secondary-500">
                      {t("pc_lot_preview_items", { count: lot.count })} · {t("pc_lot_preview_qty", { qty: lot.qty.toLocaleString() })}
                    </p>
                    {!lot.scopeNote && (
                      <p className="mt-1 text-2xs font-semibold text-amber-600">{t("pc_lot_preview_no_scope")}</p>
                    )}
                    {lot.qualification.text && (
                      <p className="mt-1 text-2xs text-secondary-500">
                        {t("pc_lot_qualification")}: {lot.qualification.text}
                      </p>
                    )}
                    {lot.delivery.text && (
                      <p className="mt-1 text-2xs text-secondary-500">
                        {t("pc_lot_delivery_days")}: {lot.delivery.text}
                      </p>
                    )}
                    <p className="mt-1 text-2xs text-secondary-500">
                      {t("pc_lot_award_method")}: {t(`pc_lot_award_${lot.award.method}`)}
                      {lot.award.source === "project" && `（${t("pc_lot_inherit_follow_project")}）`}
                    </p>
                  </div>
                ))}
              </div>
              {(missingQty > 0 || missingSpec > 0) && (
                <p className="mt-2 text-xs font-semibold text-amber-700">
                  {missingQty > 0 && t("pc_lot_preview_missing_qty", { count: missingQty })}
                  {missingQty > 0 && missingSpec > 0 && " · "}
                  {missingSpec > 0 && t("pc_lot_preview_missing_spec", { count: missingSpec })}
                </p>
              )}
              {unassignedCount === 0 && lotRows.every((l) => l.title && l.scopeNote) && missingQty === 0 && missingSpec === 0 && (
                <p className="mt-2 text-xs font-semibold text-teal-700">{t("pc_lot_preview_ok")}</p>
              )}
            </div>
          )}

          <div className="border-b border-secondary-100 pb-1 text-sm font-bold text-secondary-700">{t("pc_supplierReqs")}</div>
          <div className="rounded-xl border border-secondary-200 bg-secondary-50/40 p-3">
            <div className="text-sm font-bold text-secondary-700">{t("pc_award_rules")}</div>
            <label className="mt-2 flex items-center gap-2 text-sm text-secondary-700">
              <input
                type="checkbox"
                checked={form.allowPartialBid}
                onChange={(e) => field("allowPartialBid", e.target.checked)}
              />
              {t("pc_allow_partial_bid")}
            </label>
            <p className="mt-1 text-[11px] leading-relaxed text-secondary-500">{t("pc_allow_partial_bid_hint")}</p>
            <label className={labelCls}>
              {t("pc_max_award_lots")}
              <input
                type="number"
                min={1}
                value={form.maxAwardLots}
                disabled={!form.allowPartialBid}
                onChange={(e) => field("maxAwardLots", e.target.value)}
                placeholder={t("pc_max_award_lots_ph")}
                className={`${inputCls} disabled:cursor-not-allowed disabled:bg-secondary-100`}
              />
            </label>
            <p className="mt-1 text-[11px] leading-relaxed text-secondary-500">{t("pc_max_award_lots_hint")}</p>
          </div>
          <label className={labelCls}>
            {t("pc_supplierType")}
            <Select value={form.supplierType} onChange={(e) => field("supplierType", e.target.value)} className={inputCls}>
              {["any", "manufacturer_or_agent", "manufacturer_only"].map((v) => (
                <option key={v} value={v}>{t(`pc_supplier_type_${v}`)}</option>
              ))}
            </Select>
          </label>
          <label className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_contracting_mode")}
              <FieldHintTooltip label={t("pc_contracting_mode")} content={t("pc_contracting_mode_hint")} />
            </span>
            <Select value={form.contractingMode} onChange={(e) => field("contractingMode", e.target.value)} className={inputCls}>
              <option value="">--</option>
              {["direct", "consolidated", "undecided"].map((v) => (
                <option key={v} value={v}>{t(`pc_contract_${v}`)}</option>
              ))}
            </Select>
          </label>
          <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-3">
            <div className="text-sm font-bold text-teal-800">{t("pc_cert_baseline_title")}</div>
            <p className="mt-1 text-[11px] leading-relaxed text-teal-700">{t("pc_cert_baseline_hint")}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {form.certRequirements.length > 0 ? form.certRequirements.map((r) => (
                <span key={`${r.code}-${r.name}`} className="rounded-full bg-white px-2 py-1 text-2xs font-semibold text-teal-700">
                  {r.name}{r.mandatory ? ` · ${t("pc_cert_mandatory")}` : ""}
                </span>
              )) : <span className="text-xs text-teal-700">{t("pc_cert_empty")}</span>}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelCls}>
              {t("pc_supplierConfirmDate")}
              <input type="date" value={form.supplierConfirmDate} onChange={(e) => field("supplierConfirmDate", e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              {t("pc_contractDate")}
              <input type="date" value={form.contractDate} onChange={(e) => field("contractDate", e.target.value)} className={inputCls} />
            </label>
          </div>
          <label className={labelCls}>
            {t("pc_contactDisclosure")}
            <Select value={form.contactDisclosure} onChange={(e) => field("contactDisclosure", e.target.value)} className={inputCls}>
              {CONTACT_DISCLOSURE.map((v) => <option key={v} value={v}>{t(`pc_disc_${v}`)}</option>)}
            </Select>
          </label>
          <div className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_compliance")}
              <FieldHintTooltip label={t("pc_compliance")} content={t("pc_compliance_hint")} />
            </span>
            <div className="mt-1 flex flex-wrap gap-2">
              {COMPLIANCE_OPTIONS.map((o) => (
                <button key={o} type="button" onClick={() => field("complianceFlags", toggle(form.complianceFlags, o))}
                  title={t(`pc_comp_${o}_hint`)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${form.complianceFlags.includes(o) ? "border-amber-500 bg-amber-50 text-amber-700" : "border-secondary-300 text-secondary-600"}`}>
                  {t(`pc_comp_${o}`)}
                </button>
              ))}
            </div>
            <label className="mt-2 block text-xs font-semibold text-secondary-600">
              {t("pc_complianceNote")}
              {form.complianceFlags.includes("other") ? " *" : ""}
              <input
                value={form.complianceNote}
                onChange={(e) => field("complianceNote", e.target.value)}
                placeholder={t("pc_complianceNote_ph")}
                className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-secondary-700">
            <input type="checkbox" checked={form.authorizePublish} onChange={(e) => field("authorizePublish", e.target.checked)} />
            {t("pc_authorizePublish")} *
          </label>
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4">
            <div className="text-sm font-bold text-teal-800">{t("pc_auth_hint_title")}</div>
            <p className="mt-1 text-xs leading-relaxed text-teal-700">{t("pc_auth_hint_body")}</p>
            <p className="mt-1 text-xs text-teal-600">{t("pc_auth_hint_warning")}</p>
          </div>
        </div>
  );
}


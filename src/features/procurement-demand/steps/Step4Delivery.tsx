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

export function Step4Delivery({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, files, setFiles, attachKind, setAttachKind, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

  return (
        <div className="grid gap-6">
          <section className="grid gap-3">
            <div>
              <h3 className="text-sm font-bold text-secondary-800">{t("pc_delivery_section")}</h3>
            </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className={labelCls}>
              <span className="flex items-center gap-1">
                {t("pc_deliveryCountry")} <span className="text-rose-500">*</span>
              </span>
              <SearchableSelect
                options={countrySelectOptions}
                value={form.deliveryCountry || null}
                onChange={(value) => field("deliveryCountry", String(value ?? ""))}
                placeholder={t("pc_country_search")}
                className="mt-1"
              />
            </label>
            <label className={labelCls}>
              <span className="flex items-center gap-1">
                {t("pc_deliveryCity")} <span className="text-rose-500">*</span>
              </span>
              <input value={form.deliveryCity} onChange={(e) => field("deliveryCity", e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              {t("pc_deadlineDate")}
              <input type="date" value={form.deadlineDate} onChange={(e) => field("deadlineDate", e.target.value)} className={inputCls} />
            </label>
          </div>
          <details className="rounded-lg border border-secondary-200 bg-secondary-50/30">
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-secondary-600">
              {t("pc_advanced_delivery")}
            </summary>
            <div className="grid gap-3 border-t border-secondary-100 p-3">
              <label className={labelCls}>
                {t("pc_deliveryAddress")}
                <input value={form.deliveryAddress} onChange={(e) => field("deliveryAddress", e.target.value)} className={inputCls} />
              </label>
              <div className="flex flex-wrap items-center gap-3 text-sm text-secondary-700">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.batchDelivery} onChange={(e) => field("batchDelivery", e.target.checked)} />
                  {t("pc_batchDelivery")}
                </label>
                <input value={form.batchNote} onChange={(e) => field("batchNote", e.target.value)} placeholder={t("pc_batchNote")} className="min-w-64 flex-1 rounded-lg border border-secondary-300 px-3 py-2 text-sm" />
              </div>
              <label className={labelCls}>
                <span className="flex items-center gap-1.5">
                  {t("pc_qty_tolerance")}
                  <FieldHintTooltip label={t("pc_qty_tolerance")} content={t("pc_qty_tolerance_hint")} />
                </span>
                <input value={form.qtyTolerance} onChange={(e) => field("qtyTolerance", e.target.value)} placeholder={t("pc_qty_tolerance_ph")} className={inputCls} />
              </label>
            </div>
          </details>
          </section>
          <section className="grid gap-3 border-t border-secondary-100 pt-5">
            <div>
              <h3 className="text-sm font-bold text-secondary-800">{t("pc_trade_section")}</h3>
            </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <label className={labelCls}>
              <span className="flex items-center gap-1.5">
                {t("pc_incoterm")}
                <FieldHintTooltip label={t("pc_incoterm")} content={t("pc_incoterm_hint")} />
              </span>
              <Select
                value={form.incoterm}
                onChange={(e) => field("incoterm", e.target.value)}
                className={inputCls}
              >
                <option value="">--</option>
                {incotermsForVersion(form.incotermVersion || "2020").map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </Select>
            </label>
            <label className={labelCls}>
              {t("pc_incotermVersion")}
              <Select
                value={form.incotermVersion}
                onChange={(e) => {
                  const version = e.target.value;
                  field("incotermVersion", version);
                  field("incoterm", migrateIncoterm(form.incoterm, version));
                }}
                className={inputCls}
              >
                {INCOTERM_VERSIONS.map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </label>
            <label className={labelCls}>
              {t("pc_incotermPlace")}
              <input
                value={form.incotermPlace}
                onChange={(e) => field("incotermPlace", e.target.value)}
                placeholder={t("pc_incotermPlace_ph")}
                disabled={!form.incoterm}
                className={`${inputCls} disabled:opacity-50`}
              />
            </label>
            <label className={labelCls}>
              <span className="flex items-center gap-1">
                {form.method === "eoi" ? t("pc_deadline_eoi") : t("pc_quoteDeadline")} <span className="text-rose-500">*</span>
              </span>
              <input type="date" value={form.quoteDeadlineDate} onChange={(e) => field("quoteDeadlineDate", e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              {t("pc_rule_qa_deadline")}
              <input type="date" value={qaDeadlineDate} onChange={(e) => setQaDeadlineDate(e.target.value)} className={inputCls} />
            </label>
          </div>
          <label className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_paymentTerms")}
              <FieldHintTooltip label={t("pc_paymentTerms")} content={t("pc_payment_hint")} />
            </span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {PAYMENT_PRESET_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => field("paymentTerms", t(key))}
                  className="rounded-full border border-secondary-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-secondary-600 hover:border-teal-400 hover:text-teal-700"
                >
                  {t(key)}
                </button>
              ))}
            </div>
            <textarea
              value={form.paymentTerms}
              onChange={(e) => field("paymentTerms", e.target.value)}
              rows={2}
              placeholder={t("pc_paymentTerms_ph")}
              className={inputCls}
            />
          </label>
          <details className="rounded-lg border border-secondary-200 bg-secondary-50/30">
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-secondary-600">
              {t("pc_advanced_trade")}
            </summary>
            <div className="grid gap-3 border-t border-secondary-100 p-3">
          <label className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_logisticsNote")}
              <FieldHintTooltip label={t("pc_logisticsNote")} content={t("pc_logisticsNote_hint")} />
            </span>
            <textarea value={form.logisticsNote} onChange={(e) => field("logisticsNote", e.target.value)} rows={2} placeholder={t("pc_logisticsNote_ph")} className={inputCls} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className={labelCls}>
              <span className="flex items-center gap-1.5">
                {t("pc_installNeeds")}
                <FieldHintTooltip label={t("pc_installNeeds")} content={t("pc_installNeeds_hint")} />
              </span>
              <div className="mt-1 flex flex-wrap gap-2">
                {INSTALL_NEEDS.map((o) => (
                  <button key={o} type="button" onClick={() => field("installNeeds", toggle(form.installNeeds, o))}
                    title={t(`pc_install_${o}_hint`)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${form.installNeeds.includes(o) ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"}`}>
                    {t(`pc_install_${o}`)}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-secondary-400">{t("pc_installNeeds_note")}</p>
            </div>
            <div className={labelCls}>
              <span className="flex items-center gap-1.5">
                {t("pc_guarantees")}
                <FieldHintTooltip label={t("pc_guarantees")} content={t("pc_guarantees_hint")} />
              </span>
              <div className="mt-1">
                <GuaranteeEditor
                  value={form.guarantees}
                  onChange={(next) => field("guarantees", next)}
                />
              </div>
            </div>
          </div>
            </div>
          </details>
          </section>
        </div>
  );
}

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

export function Step0Basics({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, files, setFiles, attachKind, setAttachKind, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

  return (
        <div className="grid gap-4">
          <label className={labelCls}>
            {t("pc_titleZh")} *
            <input value={form.titleZh} onChange={(e) => field("titleZh", e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("pc_titleEn")}
            <input value={form.titleEn} onChange={(e) => field("titleEn", e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_background")}
              <FieldHintTooltip label={t("pc_background")} content={t("pc_background_hint")} />
            </span>
            <textarea value={form.background} onChange={(e) => field("background", e.target.value)} rows={4} className={inputCls} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelCls}>
              {t("pc_purpose")} *
              <Select value={form.purpose} onChange={(e) => field("purpose", e.target.value)} className={inputCls}>
                {PURPOSE_OPTIONS.map((p) => <option key={p} value={p}>{t(`pc_purpose_${p}`)}</option>)}
              </Select>
            </label>
            <label className={labelCls}>
              {t("pc_internalNo")}
              <input value={form.internalProjectNo} onChange={(e) => field("internalProjectNo", e.target.value)} className={inputCls} />
            </label>
          </div>
          <div className={labelCls}>
            {t("pc_objectTypes")} *
            <div className="mt-1 flex flex-wrap gap-2">
              {OBJECT_OPTIONS.map((o) => (
                <button key={o} type="button" onClick={() => field("objectTypes", toggle(form.objectTypes, o))}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${form.objectTypes.includes(o) ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"}`}>
                  {t(`pc_obj_${o}`)}
                </button>
              ))}
            </div>
          </div>
          {/* 采购方式：判定引导（Q1 标的形态复用上方「采购标的」）+ 方式选择器 + 采购规则。
              区分口径不要求采购方背术语——按七维判定推荐（F08），用户可改、偏离须留理由。 */}
          <div className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_method")}
              <FieldHintTooltip label={t("pc_method")} content={t("pc_method_hint")} />
            </span>
            <div className="mt-1 grid gap-2 rounded-xl border border-secondary-200 bg-secondary-50/60 p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-secondary-600">{t("pc_advisor_eval")}</span>
                {(["lowest", "scored", "intent"] as const).map((m) => (
                  <button key={m} type="button" onClick={() => setAdvisorEval(m)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${advisorEval === m ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"}`}>
                    {t(`pc_advisor_eval_${m}`)}
                  </button>
                ))}
                <span className="ml-2 font-semibold text-secondary-600">{t("pc_advisor_cycle")}</span>
                {(["once", "recurring"] as const).map((c) => (
                  <button key={c} type="button" onClick={() => setAdvisorCycle(c)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${advisorCycle === c ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"}`}>
                    {t(`pc_advisor_cycle_${c}`)}
                  </button>
                ))}
                <button type="button" onClick={() => setAdvisorAdvanced(!advisorAdvanced)}
                  className="ml-auto rounded-lg px-2 py-1 text-xs font-semibold text-secondary-500 underline decoration-dotted">
                  {t("pc_advisor_toggle")}
                </button>
              </div>
              {advisorAdvanced && (
                <div className="grid gap-2 rounded-lg border border-secondary-200 bg-white p-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-secondary-600">{t("pc_advisor_spec")}</span>
                    {(["clear", "partial", "unclear"] as const).map((s) => (
                      <button key={s} type="button" onClick={() => setAdvisorSpec(s)}
                        className={`rounded-lg border px-2.5 py-1 font-semibold ${advisorSpec === s ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"}`}>
                        {t(`pc_advisor_spec_${s}`)}
                      </button>
                    ))}
                    <span className="ml-2 font-semibold text-secondary-600">{t("pc_advisor_pre")}</span>
                    {(["no", "yes"] as const).map((v) => (
                      <button key={v} type="button" onClick={() => setAdvisorPre(v === "yes")}
                        className={`rounded-lg border px-2.5 py-1 font-semibold ${advisorPre === (v === "yes") ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"}`}>
                        {v === "yes" ? t("pc_yes") : t("pc_no")}
                      </button>
                    ))}
                  </div>
                  <label className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-secondary-600">{t("pc_advisor_rule")}</span>
                    <input value={advisorRule} onChange={(e) => setAdvisorRule(e.target.value)}
                      placeholder={t("pc_advisor_rule_ph")}
                      className="min-w-[200px] flex-1 rounded-lg border border-secondary-300 px-2.5 py-1" />
                  </label>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-teal-50 px-2.5 py-1 font-semibold text-teal-700">
                  {t("pc_method_recommended")}：{t(`pc_method_${recommendedMethod}`)}
                </span>
                {recommendation.reasonKeys.slice(0, 2).map((k) => (
                  <span key={k} className="text-secondary-500">{t(k)}</span>
                ))}
                {recommendedMethod !== form.method && (
                  PROCUREMENT_METHOD_AVAILABLE.includes(recommendedMethod) ? (
                    <button type="button" onClick={() => field("method", recommendedMethod)}
                      className="rounded-lg border border-teal-600 px-2.5 py-1 font-semibold text-teal-700">
                      {t("pc_method_adopt")}
                    </button>
                  ) : (
                    <span className="text-secondary-500">{t("pc_method_unavailable")}</span>
                  )
                )}
              </div>
              {recommendation.missingKeys.length > 0 && (
                <div className="text-xs text-amber-700">
                  {t("pc_method_missing_prefix")}
                  {recommendation.missingKeys.map((k) => t(k)).join("；")}
                </div>
              )}
              {PROCUREMENT_METHOD_AVAILABLE.includes(form.method) && form.method !== recommendedMethod && (
                <label className="grid gap-1 text-xs">
                  <span className="font-semibold text-secondary-600">{t("pc_advisor_note")}</span>
                  <input value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder={t("pc_advisor_note_ph")}
                    className="rounded-lg border border-secondary-300 px-2.5 py-1.5" />
                </label>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {METHOD_OPTIONS.map((m) => {
                const available = PROCUREMENT_METHOD_AVAILABLE.includes(m);
                if (loading) return <div className="py-10 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;

  // 回填失败必须是页面级错误态并禁止提交：空表单提交会整包覆盖原有需求。
  if (loadFailed) {
    return (
      <div className="rounded-2xl border border-secondary-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-secondary-700">{t("pc_load_failed")}</p>
        <p className="mt-1 break-all text-xs text-secondary-400">{loadFailed}</p>
        <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="mt-4 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700">
          {t("pc_retry")}
        </button>
      </div>
    );
  }
  return (
                  <button key={m} type="button" disabled={!available} onClick={() => field("method", m)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${form.method === m ? "border-teal-600 bg-teal-50 text-teal-700" : available ? "border-secondary-300 text-secondary-600" : "cursor-not-allowed border-secondary-200 text-secondary-400 opacity-60"}`}>
                    {t(`pc_method_${m}`)}
                    {!available && <span className="ml-1 text-[10px] font-normal">{t("pc_method_coming_soon")}</span>}
                  </button>
                );
              })}
            </div>
            {/* 采购规则确认区（§4.5）：发布模式可选；密封/评标法按方式派生只读展示。
                发布时消费该配置并冻结，rfq 无覆盖 = P0 行为。 */}
            <div className="mt-2 grid gap-2 rounded-xl border border-secondary-200 bg-secondary-50/60 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-secondary-600">{t("pc_rules")}</span>
                <FieldHintTooltip label={t("pc_rules")} content={t("pc_rules_hint")} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-secondary-600">{t("pc_rule_publish_mode")}</span>
                {(["public", "targeted"] as const).map((p) => (
                  <button key={p} type="button" onClick={() => setPublishMode(p)}
                    className={`rounded-lg border px-2.5 py-1 font-semibold ${publishMode === p ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"}`}>
                    {t(`pc_publish_${p}`)}
                  </button>
                ))}
                {form.method === "itb" && (
                  <label className="flex flex-wrap items-center gap-2">
                    <span className="text-secondary-600">{t("pc_rule_qa_deadline")}</span>
                    <input type="date" value={qaDeadlineDate} onChange={(e) => setQaDeadlineDate(e.target.value)}
                      className="rounded-lg border border-secondary-300 px-2 py-1" />
                  </label>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-secondary-500">
                <span>{t("pc_rule_sealed")}：{SEALED_BY_METHOD[form.method] === false ? t("pc_no") : t("pc_yes")}</span>
                <span>{t("pc_rule_award")}：{t(`pc_award_${AWARD_METHOD_BY_METHOD[form.method] ?? "lowest_price"}`)}</span>
                {form.method === "rfp" && <span>{t("pc_rule_eval_preset")}</span>}
                {form.method === "rfp" && <span>{t("pc_rule_envelope_split")}</span>}
                {form.method === "itb" && <span>{t("pc_rule_doc_package")}</span>}
              </div>
            </div>
          </div>
        </div>
  );
}


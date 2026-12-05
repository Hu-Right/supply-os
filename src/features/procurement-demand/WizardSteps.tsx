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
import { FlowStepper } from "./FlowStepper";
import { useWizardAutosave } from "./use-wizard-autosave";
import { useWizardSubmit } from "./use-wizard-submit";
import { FileDropzone } from "./FileDropzone";
import { CertRequirementsEditor } from "./CertRequirementsEditor";
import { GuaranteeEditor } from "./GuaranteeEditor";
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
} from "./api";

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
} from "./wizard-model";

import type { WizardScope } from "./use-wizard-scope";
import { Step0Basics } from "./steps/Step0Basics";
import { Step1Category } from "./steps/Step1Category";
import { Step2Items } from "./steps/Step2Items";
import { Step3Budget } from "./steps/Step3Budget";
import { Step4Delivery } from "./steps/Step4Delivery";
import { Step5Confirm } from "./steps/Step5Confirm";

export function WizardSteps({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, files, setFiles, attachKind, setAttachKind, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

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
    <div ref={rootRef} className="rounded-2xl border border-secondary-200 bg-white p-6 shadow-xs">
      <div className="mb-3 rounded-xl border border-secondary-100 bg-secondary-50/60 px-3 py-2">
        <FlowStepper current={2} compact />
      </div>

      {/* 顶部工具条：自动保存状态（三态）+ 草稿保存 */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-secondary-500">
        <span className={saveState === "error" ? "font-semibold text-red-600" : undefined}>
          {saveState === "saving"
            ? t("pc_autosave_saving")
            : saveState === "error"
              ? t("pc_autosave_error")
              : lastSavedAt
                ? `${t("pc_autosave_saved")} ${new Date(lastSavedAt).toLocaleTimeString()}`
                : t("pc_autosave_hint")}
        </span>
        <div className="flex items-center gap-2">
          {saveState === "error" && saveError && (
            <span className="max-w-[260px] truncate text-red-600" title={saveError}>{saveError}</span>
          )}
          {notice && <span className="text-teal-700">{notice}</span>}
          <button type="button" disabled={submitting} onClick={onSaveDraft} className="rounded-lg border border-secondary-300 px-3 py-1.5 font-semibold text-secondary-600 disabled:opacity-50">
            {t("pc_save_draft")}
          </button>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        {STEPS.map((label, i) => (
          <button
            key={label}
            type="button"
            onClick={() => { const msg = validateStep(step); if (msg && i > step) { setError(msg); return; } setError(""); setStep(i); }}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${step === i ? "bg-teal-600 text-white" : "bg-secondary-100 text-secondary-600"}`}
          >
            {i + 1}. {label}
          </button>
        ))}
      </div>

      {step === 0 && <Step0Basics scope={scope} />}

      {step === 1 && <Step1Category scope={scope} />}

      {step === 2 && <Step2Items scope={scope} />}

      {step === 3 && <Step3Budget scope={scope} />}

      {step === 4 && <Step4Delivery scope={scope} />}

      {step === 5 && <Step5Confirm scope={scope} />}

      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}

      <div className="mt-5 flex items-center justify-end">
        <div className="flex gap-2">
          {step > 0 && (
            <button type="button" onClick={() => { setError(""); setStep((s) => s - 1); }} className="rounded-lg border border-secondary-300 px-4 py-2 text-sm font-semibold text-secondary-600">
              {t("pc_prev")}
            </button>
          )}
          {step < 5 ? (
            <button type="button" onClick={() => { const m = validateStep(step); if (m) { setError(m); return; } setError(""); setStep((s) => s + 1); }} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white">
              {t("pc_next")}
            </button>
          ) : (
            <button type="button" disabled={submitting || !!loadFailed} onClick={onSubmit} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {submitting ? t("pc_submitting") : t("pc_submit_confirm")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
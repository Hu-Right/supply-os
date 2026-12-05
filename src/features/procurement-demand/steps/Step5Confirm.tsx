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

export function Step5Confirm({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, files, setFiles, attachKind, setAttachKind, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

  return (
        <div className="grid gap-4">
          <div className="border-b border-secondary-100 pb-1 text-sm font-bold text-secondary-700">{t("pc_supplierReqs")}</div>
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
          <label className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_supplierQuals")}
              <FieldHintTooltip label={t("pc_supplierQuals")} content={t("pc_supplierQuals_hint")} />
            </span>
            <textarea value={form.supplierQuals} onChange={(e) => field("supplierQuals", e.target.value)} rows={2} className={inputCls} />
          </label>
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


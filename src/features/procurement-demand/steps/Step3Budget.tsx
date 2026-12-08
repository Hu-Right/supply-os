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

export function Step3Budget({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, lotMeta, setLotMeta, files, setFiles, attachKind, setAttachKind, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

  const lotNos = [...new Set(items.map((it) => it.lotNo.trim()).filter(Boolean))];
  const updateLot = (no: string, patch: Partial<{ title: string; scopeNote: string }>) =>
    setLotMeta((prev) => ({
      ...prev,
      [no]: { title: prev[no]?.title ?? "", scopeNote: prev[no]?.scopeNote ?? "", ...patch },
    }));

  return (
        <div className="grid gap-4">
          {lotNos.length > 0 && (
            <div className="rounded-lg border border-secondary-200 bg-secondary-50/40 p-3">
              <div className="text-sm font-semibold text-secondary-700">{t("pc_lot_settings")}</div>
              <p className="mt-1 text-[11px] leading-relaxed text-secondary-500">{t("pc_lot_settings_hint")}</p>
              <div className="mt-2 grid gap-2">
                {lotNos.map((no) => (
                  <div key={no} className="grid gap-2 sm:grid-cols-[96px_1fr_1.5fr]">
                    <div className="flex items-center rounded-lg bg-white px-3 py-2 text-xs font-bold text-secondary-700">{no}</div>
                    <input
                      value={lotMeta[no]?.title ?? ""}
                      onChange={(e) => updateLot(no, { title: e.target.value })}
                      placeholder={t("pc_lot_title_ph")}
                      className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
                    />
                    <input
                      value={lotMeta[no]?.scopeNote ?? ""}
                      onChange={(e) => updateLot(no, { scopeNote: e.target.value })}
                      placeholder={t("pc_lot_scope_ph")}
                      className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className={labelCls}>
            {t("pc_items")}
            <div className="mt-1 grid gap-2">
              {items.map((it, idx) => (
                <div key={idx} className="grid gap-2 rounded-lg border border-secondary-200 p-3 sm:grid-cols-[1fr_2fr_1fr_1fr]">
                  <input placeholder={t("pc_item_lot")} value={it.lotNo} onChange={(e) => setItem(idx, { lotNo: e.target.value })} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm" />
                  <div className="truncate text-sm text-secondary-600">{it.nameZh || "—"}</div>
                  <input placeholder={t("pc_item_qty")} value={it.quantity} onChange={(e) => setItem(idx, { quantity: e.target.value })} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm" />
                  <input placeholder={t("pc_item_unit")} value={it.qtyUnit} onChange={(e) => setItem(idx, { qtyUnit: e.target.value })} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm" />
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-secondary-400">{t("pc_items_lang_hint")}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className={labelCls}>
              <span className="flex items-center gap-1.5">
                {t("pc_budget")}
                <FieldHintTooltip label={t("pc_budget")} content={t("pc_budget_hint")} />
              </span>
              <input
                value={form.budgetAmount}
                onChange={(e) => field("budgetAmount", e.target.value)}
                inputMode="decimal"
                placeholder="1000000"
                className={inputCls}
              />
            </label>
            <label className={labelCls}>
              {t("pc_currency")}
              <Select value={form.budgetCurrency} onChange={(e) => field("budgetCurrency", e.target.value)} className={inputCls}>
                {[...new Set<string>([...PROCUREMENT_CURRENCIES, form.budgetCurrency].filter(Boolean))].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </label>
            <label className={labelCls}>
              <span className="flex items-center gap-1.5">
                {t("pc_funding_source")}
                <FieldHintTooltip label={t("pc_funding_source")} content={t("pc_funding_source_hint")} />
              </span>
              <Select value={form.fundingSource} onChange={(e) => field("fundingSource", e.target.value)} className={inputCls}>
                <option value="">--</option>
                {["government", "intl_aid", "self_funded", "other"].map((v) => (
                  <option key={v} value={v}>{t(`pc_funding_${v}`)}</option>
                ))}
              </Select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-secondary-700">
            <input type="checkbox" checked={form.budgetPublic} onChange={(e) => field("budgetPublic", e.target.checked)} />
            {t("pc_budgetPublic")}
          </label>
        </div>
  );
}


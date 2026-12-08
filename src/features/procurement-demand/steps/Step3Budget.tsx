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
  AWARD_METHOD,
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
  type LotMeta,
  EMPTY_LOT_META,
} from "../wizard-model";


import type { WizardScope } from "../use-wizard-scope";

export function Step3Budget({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, lotMeta, setLotMeta, files, setFiles, attachKind, setAttachKind, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

  const lotNos = [...new Set(items.map((it) => it.lotNo.trim()).filter(Boolean))];
  const updateLot = (no: string, patch: Partial<LotMeta>) =>
    setLotMeta((prev) => ({
      ...prev,
      [no]: { ...EMPTY_LOT_META, ...prev[no], ...patch },
    }));
  const awardOptions = [
    { value: "", key: "pc_lot_award_follow" },
    { value: AWARD_METHOD.LOWEST_PRICE, key: "pc_lot_award_lowest_price" },
    { value: AWARD_METHOD.LOWEST_EVALUATED, key: "pc_lot_award_lowest_evaluated" },
    { value: AWARD_METHOD.COMPREHENSIVE, key: "pc_lot_award_comprehensive" },
    { value: AWARD_METHOD.ELIGIBILITY_FILTER, key: "pc_lot_award_eligibility_filter" },
  ];
  const [selectedItems, setSelectedItems] = useState<number[]>([]);
  const [bulkLotNo, setBulkLotNo] = useState("");
  const selectableIndexes = items
    .map((it, idx) => (it.nameZh.trim() ? idx : -1))
    .filter((idx) => idx >= 0);
  const allSelected = selectableIndexes.length > 0 && selectableIndexes.every((idx) => selectedItems.includes(idx));
  const toggleAll = () => setSelectedItems(allSelected ? [] : selectableIndexes);
  const toggleItem = (idx: number) =>
    setSelectedItems((prev) => (prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]));
  const assignBulkLot = () => {
    const lotNo = bulkLotNo.trim();
    if (!lotNo || selectedItems.length === 0) return;
    setItems((prev) => prev.map((it, idx) => (
      selectedItems.includes(idx) && it.nameZh.trim() ? { ...it, lotNo } : it
    )));
    setSelectedItems([]);
    setBulkLotNo("");
  };

  return (
        <div className="grid gap-4">
          {lotNos.length > 0 && (
            <div className="rounded-lg border border-secondary-200 bg-secondary-50/40 p-3">
              <div className="text-sm font-semibold text-secondary-700">{t("pc_lot_settings")}</div>
              <p className="mt-1 text-[11px] leading-relaxed text-secondary-500">{t("pc_lot_settings_hint")}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-teal-700">{t("pc_lot_inherit_hint")}</p>
              <div className="mt-2 grid gap-2">
                {lotNos.map((no) => {
                  const meta = lotMeta[no] ?? EMPTY_LOT_META;
                  return (
                    <details key={no} className="rounded-lg border border-secondary-200 bg-white">
                      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm font-semibold text-secondary-700">
                        <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{no}</span>
                        <span className={meta.title ? "" : "text-rose-600"}>
                          {meta.title || t("pc_lot_preview_unnamed")}
                        </span>
                        <span className="text-[11px] font-normal text-secondary-400">
                          {t("pc_lot_settings_summary")}
                        </span>
                      </summary>
                      <div className="grid gap-3 border-t border-secondary-100 p-3">
                        <div className="grid gap-2 sm:grid-cols-2">
                          <input
                            value={meta.title}
                            onChange={(e) => updateLot(no, { title: e.target.value })}
                            placeholder={t("pc_lot_title_ph")}
                            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
                          />
                          <input
                            value={meta.scopeNote}
                            onChange={(e) => updateLot(no, { scopeNote: e.target.value })}
                            placeholder={t("pc_lot_scope_ph")}
                            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
                          />
                        </div>
                        <label className="text-xs font-semibold text-secondary-600">
                          {t("pc_lot_qualification")}
                          <span className="ml-1 rounded bg-teal-50 px-1 py-0.5 text-2xs font-semibold text-teal-700">{t("pc_lot_inherit_add")}</span>
                          <textarea
                            value={meta.qualificationRequirements}
                            onChange={(e) => updateLot(no, { qualificationRequirements: e.target.value })}
                            rows={2}
                            placeholder={t("pc_lot_qualification_ph")}
                            className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                          />
                        </label>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="text-xs font-semibold text-secondary-600">
                            {t("pc_lot_technical")}
                            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_lot_only")}</span>
                            <textarea
                              value={meta.technicalRequirements}
                              onChange={(e) => updateLot(no, { technicalRequirements: e.target.value })}
                              rows={2}
                              placeholder={t("pc_lot_technical_ph")}
                              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                            />
                          </label>
                          <label className="text-xs font-semibold text-secondary-600">
                            {t("pc_lot_acceptance")}
                            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_lot_only")}</span>
                            <textarea
                              value={meta.acceptanceMethod}
                              onChange={(e) => updateLot(no, { acceptanceMethod: e.target.value })}
                              rows={2}
                              placeholder={t("pc_lot_acceptance_ph")}
                              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                            />
                          </label>
                        </div>
                        <label className="text-xs font-semibold text-secondary-600">
                          {t("pc_lot_warranty")}
                          <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_lot_only")}</span>
                          <input
                            value={meta.warrantyTerms}
                            onChange={(e) => updateLot(no, { warrantyTerms: e.target.value })}
                            placeholder={t("pc_lot_warranty_ph")}
                            className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                          />
                        </label>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="text-xs font-semibold text-secondary-600">
                            {t("pc_lot_delivery_days")}
                            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_override")}</span>
                            <input
                              type="number"
                              min={0}
                              value={meta.deliveryDays}
                              onChange={(e) => updateLot(no, { deliveryDays: e.target.value })}
                              placeholder={t("pc_lot_delivery_days_ph")}
                              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                            />
                          </label>
                          <label className="text-xs font-semibold text-secondary-600">
                            {t("pc_lot_delivery_note")}
                            <input
                              value={meta.deliveryNote}
                              onChange={(e) => updateLot(no, { deliveryNote: e.target.value })}
                              placeholder={t("pc_lot_delivery_note_ph")}
                              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                            />
                          </label>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <label className="text-xs font-semibold text-secondary-600">
                            {t("pc_lot_award_method")}
                            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_override")}</span>
                            <select
                              value={meta.awardMethod}
                              onChange={(e) => updateLot(no, { awardMethod: e.target.value })}
                              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                            >
                              {awardOptions.map((o) => <option key={o.value} value={o.value}>{t(o.key)}</option>)}
                            </select>
                          </label>
                          <label className="text-xs font-semibold text-secondary-600">
                            {t("pc_lot_award_note")}
                            <input
                              value={meta.awardNote}
                              onChange={(e) => updateLot(no, { awardNote: e.target.value })}
                              placeholder={t("pc_lot_award_note_ph")}
                              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
                            />
                          </label>
                        </div>
                      </div>
                    </details>
                  );
                })}
              </div>
            </div>
          )}

          <div className={labelCls}>
            {t("pc_items")}
            <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-secondary-200 bg-secondary-50/40 p-2 text-xs">
              <label className="flex items-center gap-1.5 font-semibold text-secondary-600">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                {t("pc_bulk_select_all")}
              </label>
              <span className="text-secondary-500">{t("pc_bulk_selected", { count: selectedItems.length })}</span>
              <input
                value={bulkLotNo}
                onChange={(e) => setBulkLotNo(e.target.value)}
                placeholder={t("pc_bulk_lot_ph")}
                className="w-32 rounded-lg border border-secondary-300 px-2 py-1 text-xs"
              />
              <button
                type="button"
                onClick={assignBulkLot}
                disabled={!bulkLotNo.trim() || selectedItems.length === 0}
                className="rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t("pc_bulk_assign")}
              </button>
            </div>
            <div className="mt-1 grid gap-2">
              {items.map((it, idx) => (
                <div key={idx} className="grid gap-2 rounded-lg border border-secondary-200 p-3 sm:grid-cols-[auto_1fr_2fr_1fr_1fr]">
                  <input
                    type="checkbox"
                    checked={selectedItems.includes(idx)}
                    disabled={!it.nameZh.trim()}
                    onChange={() => toggleItem(idx)}
                    className="self-center"
                  />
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


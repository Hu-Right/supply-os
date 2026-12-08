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

export function Step2Items({ scope }: { scope: WizardScope }) {
  const { step, setStep, form, setForm, items, setItems, lotMeta, files, setFiles, attachKind, setAttachKind, attachLotNo, setAttachLotNo, attachments, l1Options, setL1Options, l2Options, setL2Options, l3Options, setL3Options, projectId, setProjectId, loading, setLoading, submitting, setSubmitting, error, setError, lastSavedAt, setLastSavedAt, saveState, setSaveState, saveError, setSaveError, notice, setNotice, loadFailed, setLoadFailed, reloadKey, setReloadKey, importMsg, setImportMsg, importing, setImporting, advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle, advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec, advisorPre, setAdvisorPre, advisorRule, setAdvisorRule, decisionNote, setDecisionNote, publishMode, setPublishMode, qaDeadlineDate, setQaDeadlineDate, t, locale, persist, syncUrl, validateStep, onSubmit, onSaveDraft, rootRef, projectIdRef, hydratedRef, field, setItem, toggle, derivedUgt, recommendation, recommendedMethod, advisorInputs, countrySelectOptions, onImportExcel, STEPS, inputCls, labelCls, } = scope;

  const importedLotNos = [...new Set(items.map((it) => it.lotNo.trim()).filter(Boolean))];
  const importedLots = importedLotNos.map((no) => ({
    no,
    title: lotMeta[no]?.title || no,
    count: items.filter((it) => it.lotNo.trim() === no && it.nameZh.trim()).length,
    qualification: lotMeta[no]?.qualificationRequirements || "",
    deliveryDays: lotMeta[no]?.deliveryDays || "",
    awardMethod: lotMeta[no]?.awardMethod || "",
  }));

  return (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className={labelCls}>{t("pc_items")} *</div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <a
                href="/downloads/templates/procurement-items-import-template.xlsx"
                download
                className="text-teal-700 underline"
              >
                {t("pc_import_template_xlsx")}
              </a>
              <label className="cursor-pointer rounded-lg border border-dashed border-secondary-300 px-3 py-1.5 text-xs font-semibold text-secondary-600 hover:bg-secondary-50">
                {importing ? "…" : t("pc_import_excel")}
                <input type="file" accept=".xlsx" className="hidden" onChange={(e) => { void onImportExcel(e.target.files?.[0] ?? null); e.target.value = ""; }} />
              </label>
            </div>
          </div>
          {importMsg && <div className="rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-800">{importMsg}</div>}
          {importMsg && importedLots.length > 0 && (
            <div className="rounded-lg border border-teal-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-teal-800">{t("pc_lot_preview_title")}</div>
                <span className="text-[11px] font-semibold text-teal-700">
                  {t("pc_lot_preview_summary", { lots: importedLots.length, items: items.filter((it) => it.nameZh.trim()).length })}
                </span>
              </div>
              <div className="mt-2 grid max-h-56 gap-1.5 overflow-y-auto">
                {importedLots.map((lot) => (
                  <div key={lot.no} className="rounded border border-secondary-100 px-2.5 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{lot.no}</span>
                      <span className="font-semibold text-secondary-700">{lot.title}</span>
                      <span className="text-secondary-400">{t("pc_lot_preview_items", { count: lot.count })}</span>
                    </div>
                    {lot.qualification && (
                      <p className="mt-1 text-secondary-500">{t("pc_lot_qualification")}: {lot.qualification}</p>
                    )}
                    {lot.deliveryDays && (
                      <p className="mt-0.5 text-secondary-500">{t("pc_lot_delivery_days")}: {lot.deliveryDays}</p>
                    )}
                    {lot.awardMethod && (
                      <p className="mt-0.5 text-secondary-500">{t("pc_lot_award_method")}: {t(`pc_lot_award_${lot.awardMethod}`)}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="grid gap-2">
            {items.map((it, idx) => (
              <div key={idx} className="grid gap-2 rounded-lg border border-secondary-200 p-3 sm:grid-cols-[2fr_3fr_auto_auto_auto]">
                <input placeholder={t("pc_item_name")} value={it.nameZh} onChange={(e) => setItem(idx, { nameZh: e.target.value })} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm" />
                <input placeholder={t("pc_item_spec")} value={it.spec} onChange={(e) => setItem(idx, { spec: e.target.value })} className="rounded-lg border border-secondary-300 px-3 py-2 text-sm" />
                <label className="flex items-center gap-1 text-xs text-secondary-600">
                  <input type="checkbox" checked={it.alternativesAllowed} onChange={(e) => setItem(idx, { alternativesAllowed: e.target.checked })} />
                  {t("pc_item_alt")}
                </label>
                <button type="button" onClick={() => setItems((p) => (p.length > 1 ? p.filter((_, i) => i !== idx) : p))} className="rounded-lg border border-secondary-300 px-2 text-xs text-secondary-500">✕</button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setItems((p) => [...p, { ...EMPTY_ITEM }])} className="rounded-lg border border-dashed border-secondary-300 px-3 py-2 text-xs text-secondary-500">
            + {t("pc_item_add")}
          </button>

          <div className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_attachments")}
              <FieldHintTooltip label={t("pc_attachments")} content={t("pc_attachments_hint")} />
            </span>
            <div className="mt-1">
              <div className="mb-2 flex flex-wrap gap-2">
                <Select value={attachKind} onChange={(e) => setAttachKind(e.target.value)} className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm sm:w-64">
                  {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{t(`pc_attach_${k}`)}</option>)}
                </Select>
                <Select value={attachLotNo} onChange={(e) => setAttachLotNo(e.target.value)} className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm sm:w-64" aria-label={t("pc_attach_lot")}>
                  <option value="">{t("pc_attach_lot_none")}</option>
                  {importedLotNos.map((no) => <option key={no} value={no}>{no}</option>)}
                </Select>
              </div>
              <FileDropzone
                accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.zip"
                maxSizeBytes={20 * 1024 * 1024}
                multiple
                files={files}
                onFilesChange={setFiles}
                onReject={(r) => setError(r === "size" ? t("pc_fz_err_size") : t("pc_fz_err_type"))}
              />
              {attachments.length > 0 && (
                <div className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-secondary-200 bg-white p-2">
                  <p className="text-[11px] font-bold text-secondary-500">{t("pc_attach_existing")}</p>
                  {attachments.map((a) => (
                    <div key={a.id} className="flex flex-wrap items-center gap-2 text-xs text-secondary-600">
                      <span className="truncate">{a.filename}</span>
                      <span className="rounded bg-secondary-100 px-1.5 py-0.5 text-2xs font-semibold text-secondary-500">
                        {a.lotNo || t("pc_attach_lot_none")}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
  );
}


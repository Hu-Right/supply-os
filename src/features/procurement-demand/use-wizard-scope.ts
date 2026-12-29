/**
 * RFQ 发布向导的状态与副作用（控制器 hook）
 *
 * @module features/procurement-demand/use-wizard-scope
 * @description 从 ProcurementWizard 拆出：表单/品目/附件状态、派生值、数据装载、
 *              导入导出、附件上传等全部逻辑；渲染层（WizardSteps）通过 scope 读取。
 */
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
import { commodityNodeChain } from "@/shared/constants/commodity-code";
import { certRequirementsFromText, certRequirementsText } from "./lot-cert-text";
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
  type LotMeta,
  EMPTY_LOT_META,
} from "./wizard-model";


export function useWizardScope(props: { editId?: number; onSubmitted?: () => void }) {
  const { t, locale } = useLocale();
  const rootRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [items, setItems] = useState<ItemRow[]>([{ ...EMPTY_ITEM }]);
  /** 标包元信息：key = lotNo；向导只维护编号，名称/范围/资质/交付/评标在这里补 */
  const [lotMeta, setLotMeta] = useState<Record<string, LotMeta>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [attachKind, setAttachKind] = useState("purchase_list");
  const [attachLotNo, setAttachLotNo] = useState("");
  const [attachments, setAttachments] = useState<ProjectDetail["attachments"]>([]);
  const [listConsistencyConfirmed, setListConsistencyConfirmed] = useState(false);
  const [l1Options, setL1Options] = useState<CommodityTreeOption[]>([]);
  const [l2Options, setL2Options] = useState<CommodityTreeOption[]>([]);
  const [l3Options, setL3Options] = useState<CommodityTreeOption[]>([]);
  const [projectId, setProjectId] = useState<number | null>(props.editId ?? null);
  const [loading, setLoading] = useState(Boolean(props.editId));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  /** 保存状态：失败必须可见（旧实现 `catch {}` 静默吞掉，用户在"自动保存"提示下丢光整份内容） */
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  /** 回填失败：禁止提交（否则空白表单提交会整包覆盖原有内容） */
  const [loadFailed, setLoadFailed] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [importMsg, setImportMsg] = useState("");
  const [importing, setImporting] = useState(false);
  /** 三问引导（Q2 评定标口径 / Q3 供货周期）——随自动保存落 method_decisions；Q1 复用 objectTypes */
  const [advisorEval, setAdvisorEval] = useState<MethodAdvisorEvalMode>("lowest");
  const [advisorCycle, setAdvisorCycle] = useState<MethodAdvisorCycle>("once");
  /** 七维高级判定（可折叠；P1a 暴露规格明确性/先征集/强制程序三维，其余由派生与预算字段承载） */
  const [advisorAdvanced, setAdvisorAdvanced] = useState(false);
  const [advisorSpec, setAdvisorSpec] = useState<MethodSpecClarity>("clear");
  const [advisorPre, setAdvisorPre] = useState(false);
  const [advisorRule, setAdvisorRule] = useState("");
  /** 偏离系统推荐方式时的理由（method_decisions.buyer_note） */
  const [decisionNote, setDecisionNote] = useState("");
  /** 采购规则：发布模式（prequalified 属短名单后续项目，向导不直选） */
  const [publishMode, setPublishMode] = useState("public");
  /** 采购规则：ITB 答疑截止（日期，存东八区 23:59:59；须早于截标） */
  const [qaDeadlineDate, setQaDeadlineDate] = useState("");

  const projectIdRef = useRef<number | null>(props.editId ?? null);
  const hydratedRef = useRef(!props.editId);

  const field = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((p) => ({ ...p, [k]: v }));
  const setItem = (idx: number, patch: Partial<ItemRow>) =>
    setItems((p) => p.map((x, i) => (i === idx ? { ...x, ...patch } : x)));
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  useEffect(() => {
    projectIdRef.current = projectId;
  }, [projectId]);

  // UGT 骨架树（复用现有 commodityTree API；发布定位到小类）
  useEffect(() => {
    let cancelled = false;
    fetchCommodityTreeChildren("")
      .then((rows) => { if (!cancelled) setL1Options(rows); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!form.categoryL1) { setL2Options([]); return; }
    let cancelled = false;
    fetchCommodityTreeChildren(form.categoryL1)
      .then((rows) => { if (!cancelled) setL2Options(rows); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [form.categoryL1]);
  useEffect(() => {
    if (!form.categoryL2) { setL3Options([]); return; }
    let cancelled = false;
    fetchCommodityTreeChildren(form.categoryL2)
      .then((rows) => { if (!cancelled) setL3Options(rows); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [form.categoryL2]);

  // 编辑模式回填
  useEffect(() => {
    if (!props.editId) return;
    let cancelled = false;
    setLoadFailed("");
    setLoading(true);
    fetchProject(props.editId)
      .then((d: ProjectDetail) => {
        if (cancelled) return;
        const savedCategory = d.items[0]?.ugtCode ?? d.primaryUgtCode ?? "";
        const [categoryL1, categoryL2, categoryL3] = commodityNodeChain(savedCategory);
        setForm((p: FormState) => ({
          ...p,
          titleZh: d.titleZh,
          titleEn: d.titleEn,
          background: d.background,
          otherNotes: d.otherNotes || "",
          purpose: d.purpose || "real",
          internalProjectNo: d.internalProjectNo,
          objectTypes: d.objectTypes.length ? d.objectTypes : ["goods"],
          method: d.method || "rfq",
          usageEnv: d.usageEnv || "",
          certRequirements: parseCertRequirements(d.certRequirements),
          budgetAmount: d.budgetAmount == null ? "" : String(d.budgetAmount),
          budgetCurrency: d.budgetCurrency || "CNY",
          maxPriceAmount: d.maxPriceAmount == null ? "" : String(d.maxPriceAmount),
          budgetPublic: d.budgetPublic ?? d.budgetAmount != null,
          deliveryCountry: d.deliveryCountryCode || guessCountryCode(d.deliveryCountry) || "",
          deliveryCity: d.deliveryCity,
          deliveryAddress: d.deliveryAddress,
          deadlineDate: d.deadlineDate,
          installNeeds: d.installNeeds,
          incoterm: d.incoterm,
          incotermPlace: d.incotermPlace || "",
          incotermVersion: d.incotermVersion || "2020",
          paymentTerms: d.paymentTerms,
          guarantees: parseGuarantees(d.guaranteeConfig, d.guarantees),
          batchDelivery: Boolean(d.batchDelivery),
          batchNote: d.batchNote || "",
          logisticsNote: d.logisticsNote || "",
          fundingSource: d.fundingSource || "",
          contractingMode: d.contractingMode || "",
          qtyTolerance: d.qtyTolerance || "",
          supplierType: d.supplierType || "any",
          supplierQuals: d.supplierQuals,
          supplierConfirmDate: d.supplierConfirmDate,
          contractDate: d.contractDate,
          quoteDeadlineDate: d.quoteDeadlineAt ? new Date(d.quoteDeadlineAt * 1000).toISOString().slice(0, 10) : "",
          complianceFlags: d.compliance && Array.isArray(d.compliance.flags) ? (d.compliance.flags as string[]) : [],
          complianceNote: d.compliance && typeof d.compliance.note === "string" ? d.compliance.note : "",
          authorizePublish: true,
          contactDisclosure: d.contactDisclosure || "org_only",
          allowPartialBid: d.allowPartialBid !== false,
          maxAwardLots: d.maxAwardLots == null ? "" : String(d.maxAwardLots),
          categoryL1,
          categoryL2,
          categoryL3,
        }));
        setQaDeadlineDate(d.qaDeadlineAt ? new Date(d.qaDeadlineAt * 1000).toISOString().slice(0, 10) : "");
        // 标包回填：用 lots 的 id ↔ items.lotId 还原 lotNo。
        // 旧实现写死 lotNo:""，把"编辑一次"变成"把整张标包表删空"（persist 以 lotNo 反推 lots）。
        const lotNoById = new Map<number, string>(
          d.lots
            .filter((l) => l.id != null)
            .map((l) => [l.id as number, l.lotNo]),
        );
        setLotMeta(Object.fromEntries(
          d.lots.map((l) => {
            const certs = l.qualificationRequirementsJson?.length
              ? l.qualificationRequirementsJson
              : certRequirementsFromText(l.qualificationRequirements);
            return [l.lotNo, {
              title: l.title || l.lotNo,
              scopeNote: l.scopeNote || "",
              qualificationRequirements: certRequirementsText(certs),
              qualificationRequirementsJson: certs,
              technicalRequirements: l.technicalRequirements || "",
              acceptanceMethod: l.acceptanceMethod || "",
              warrantyTerms: l.warrantyTerms || "",
              deliveryDays: l.deliveryDays == null ? "" : String(l.deliveryDays),
              deliveryNote: l.deliveryNote || "",
              awardMethod: l.awardMethod || "",
              awardNote: l.awardNote || "",
            } satisfies LotMeta];
          }),
        ));
        setAttachments(d.attachments);
        setItems(
          d.items.length
            ? d.items.map((it) => ({
                lotNo: it.lotId != null ? lotNoById.get(it.lotId) ?? "" : "",
                nameZh: it.nameZh,
                spec: it.spec,
                quantity: it.quantity == null ? "" : String(it.quantity),
                qtyUnit: it.qtyUnit,
                                alternativesAllowed: it.alternativesAllowed !== false,
              }))
            : [{ ...EMPTY_ITEM }],
        );
        setLoading(false);
        hydratedRef.current = true;
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = (err as Error).message || t("pc_load_failed");
        setError(msg);
        setLoadFailed(msg);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [props.editId, reloadKey, t]);

  const derivedUgt = useMemo(
    () => form.categoryL3 || form.categoryL2 || form.categoryL1 || "",
    [form.categoryL1, form.categoryL2, form.categoryL3],
  );

  /** 七维判定 → 推荐（随填报动态重算；用户可改，偏离须留理由） */
  const recommendation = useMemo(
    () =>
      recommendMethodV2({
        objectTypes: form.objectTypes,
        specClarity: advisorSpec,
        solutionComparison: advisorEval === "scored",
        recurring: advisorCycle === "recurring",
        preSourcing: advisorEval === "intent" || advisorPre,
        budgetKnown: form.budgetAmount.trim() !== "",
        mandatoryRuleMethod: advisorRule.trim() || null,
      }),
    [form.objectTypes, form.budgetAmount, advisorSpec, advisorEval, advisorCycle, advisorPre, advisorRule],
  );
  const recommendedMethod = recommendation.method;
  /** 判定输入快照（自动保存时随存随落 method_decisions） */
  const advisorInputs = useMemo(
    () => ({
      objectTypes: form.objectTypes,
      specClarity: advisorSpec,
      solutionComparison: advisorEval === "scored",
      recurring: advisorCycle === "recurring",
      preSourcing: advisorEval === "intent" || advisorPre,
      budgetKnown: form.budgetAmount.trim() !== "",
      mandatoryRuleMethod: advisorRule.trim() || null,
    }),
    [form.objectTypes, form.budgetAmount, advisorSpec, advisorEval, advisorCycle, advisorPre, advisorRule],
  );

  const countrySelectOptions = useMemo(
    () => countryOptions(locale).map((item) => ({ value: item.code, label: `${item.name}（${item.code}）` })),
    [locale],
  );

  /** 主表 + 明细落库（不含附件；附件只在显式保存/提交时上传） */
  const { persist, syncUrl } = useWizardAutosave({
    form, items, lotMeta, locale, derivedUgt, recommendedMethod, decisionNote, advisorInputs,
    publishMode, qaDeadlineDate, loading, submitting, t, projectIdRef, hydratedRef,
    setProjectId, setSaveState, setSaveError, setLastSavedAt,
  });

  const { validateStep, onSubmit, onSaveDraft } = useWizardSubmit({
    form, items, lotMeta, derivedUgt, files, attachKind, attachLotNo, projectId, loadFailed,
    listConsistencyConfirmed, qaDeadlineDate, t,
    setProjectId, projectIdRef, persist, syncUrl, setStep, setError, setSubmitting,
    setNotice, setLastSavedAt, setSaveState, setSaveError, setAttachments, onSubmitted: props.onSubmitted,
  });

  useEffect(() => {
    setListConsistencyConfirmed(false);
  }, [items, files, attachments]);

  const onImportExcel = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    setError("");
    setImportMsg("");
    try {
      const r = await parseProductListFile(file);
      const rows: ItemRow[] = r.items.map((it) => ({
        lotNo: it.lotNo,
        nameZh: it.nameZh,
        spec: it.spec,
        quantity: it.quantity == null ? "" : String(it.quantity),
        qtyUnit: it.qtyUnit || "件",
        alternativesAllowed: true,
      }));
      // 导入视为「整张清单替换」，与导出当前清单再导入的回流语义一致；
      // 追加式导入会把导出的 132 行再追加一遍，造成整单重复。
      setItems(rows);
      // Excel 里的标包信息随整张清单一起替换；同一包多行只取第一个非空值
      const importedMeta: Record<string, LotMeta> = {};
      for (const it of r.items) {
        if (!it.lotNo) continue;
        const current = importedMeta[it.lotNo];
        const ownCertText = it.lotQualification.trim();
        const certs = ownCertText
          ? certRequirementsFromText(ownCertText)
          : current?.qualificationRequirementsJson ?? [];
        importedMeta[it.lotNo] = {
          ...EMPTY_LOT_META,
          ...current,
          title: current?.title || it.lotTitle.trim(),
          scopeNote: current?.scopeNote || it.lotScopeNote.trim(),
          qualificationRequirements: certRequirementsText(certs),
          qualificationRequirementsJson: certs,
          technicalRequirements: current?.technicalRequirements || it.lotTechnical.trim(),
          acceptanceMethod: current?.acceptanceMethod || it.lotAcceptance.trim(),
          warrantyTerms: current?.warrantyTerms || it.lotWarranty.trim(),
          deliveryDays:
            current?.deliveryDays ||
            (it.lotDeliveryDays != null ? String(it.lotDeliveryDays) : ""),
          deliveryNote: current?.deliveryNote || it.lotDeliveryNote.trim(),
          awardMethod: current?.awardMethod || it.lotAwardMethod.trim(),
          awardNote: current?.awardNote || it.lotAwardNote.trim(),
        };
      }
      setLotMeta(importedMeta);
      setImportMsg(`${t("pc_import_done_replace")} ${rows.length}${r.skipped ? ` · ${t("pc_import_skipped")} ${r.skipped}` : ""}`);
    } catch (err) {
      setError((err as Error).message || t("pc_import_failed"));
    } finally {
      setImporting(false);
    }
  };


  const STEPS = [t("pc_step1"), t("pc_step2"), t("pc_step3"), t("pc_step4"), t("pc_step5"), t("pc_step6"), t("pc_step7")];
  const inputCls = "mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm";
  const labelCls = "text-sm font-semibold text-secondary-700";

  return {
    step,
    setStep,
    form,
    setForm,
    items,
    setItems,
    lotMeta,
    setLotMeta,
    files,
    setFiles,
    attachKind,
    setAttachKind,
    attachLotNo,
    setAttachLotNo,
    attachments,
    listConsistencyConfirmed,
    setListConsistencyConfirmed,
    l1Options,
    setL1Options,
    l2Options,
    setL2Options,
    l3Options,
    setL3Options,
    projectId,
    setProjectId,
    loading,
    setLoading,
    submitting,
    setSubmitting,
    error,
    setError,
    lastSavedAt,
    setLastSavedAt,
    saveState,
    setSaveState,
    saveError,
    setSaveError,
    notice,
    setNotice,
    loadFailed,
    setLoadFailed,
    reloadKey,
    setReloadKey,
    importMsg,
    setImportMsg,
    importing,
    setImporting,
    advisorEval,
    setAdvisorEval,
    advisorCycle,
    setAdvisorCycle,
    advisorAdvanced,
    setAdvisorAdvanced,
    advisorSpec,
    setAdvisorSpec,
    advisorPre,
    setAdvisorPre,
    advisorRule,
    setAdvisorRule,
    decisionNote,
    setDecisionNote,
    publishMode,
    setPublishMode,
    qaDeadlineDate,
    setQaDeadlineDate,
    t,
    locale,
    persist,
    syncUrl,
    validateStep,
    onSubmit,
    onSaveDraft,
    rootRef,
    projectIdRef,
    hydratedRef,
    field,
    setItem,
    toggle,
    derivedUgt,
    recommendation,
    recommendedMethod,
    advisorInputs,
    countrySelectOptions,
    onImportExcel,
    STEPS,
    inputCls,
    labelCls,
  };
}

export type WizardScope = ReturnType<typeof useWizardScope>;

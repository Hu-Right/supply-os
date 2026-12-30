/**
 * RFQ 发布向导的状态与副作用（控制器 hook）
 *
 * @module features/procurement-demand/use-wizard-scope
 * @description 从 ProcurementWizard 拆出：表单/附件状态、派生值、数据装载与
 *              附件上传等逻辑；渲染层（WizardSteps）通过 scope 读取。
 */
"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/core/i18n";
import { fetchCommodityTreeChildren, type CommodityTreeOption } from "@/core/api/commodityTree";
import { commodityNodeChain } from "@/shared/constants/commodity-code";
import { useWizardAutosave } from "./use-wizard-autosave";
import { useWizardSubmit } from "./use-wizard-submit";
import { countryOptions, guessCountryCode } from "@/shared/constants/countries";
import {
  recommendMethodV2,
  type MethodAdvisorCycle,
  type MethodAdvisorEvalMode,
  type MethodSpecClarity,
} from "@/shared/utils/procurement-method";
import { fetchProject, type ProjectDetail } from "./api";
import { DEFAULT_FORM, type FormState } from "./wizard-model";

export function useWizardScope(props: { editId?: number; onSubmitted?: () => void }) {
  const { t, locale } = useLocale();
  const rootRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [purchaseFiles, setPurchaseFiles] = useState<File[]>([]);
  const [requirementFiles, setRequirementFiles] = useState<File[]>([]);
  const [otherFiles, setOtherFiles] = useState<File[]>([]);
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

  // 编辑模式回填：只映射当前发布表单仍可编辑的字段；历史明细/标包/详细要求不再回填到表单。
  useEffect(() => {
    if (!props.editId) return;
    let cancelled = false;
    setLoadFailed("");
    setLoading(true);
    fetchProject(props.editId)
      .then((d: ProjectDetail) => {
        if (cancelled) return;
        const savedCategory = d.primaryUgtCode || d.items[0]?.ugtCode || "";
        const [categoryL1, categoryL2, categoryL3] = commodityNodeChain(savedCategory);
        setForm((p: FormState) => ({
          ...p,
          titleZh: d.titleZh,
          background: d.background,
          otherNotes: d.otherNotes || "",
          purpose: d.purpose || "real",
          internalProjectNo: d.internalProjectNo,
          objectTypes: d.objectTypes.length ? d.objectTypes : ["goods"],
          method: d.method || "rfq",
          usageEnv: d.usageEnv || "",
          budgetAmount: d.budgetAmount == null ? "" : String(d.budgetAmount),
          budgetCurrency: d.budgetCurrency || "CNY",
          maxPriceAmount: d.maxPriceAmount == null ? "" : String(d.maxPriceAmount),
          budgetPublic: d.budgetPublic ?? d.budgetAmount != null,
          deliveryCountry: d.deliveryCountryCode || guessCountryCode(d.deliveryCountry) || "",
          fundingSource: d.fundingSource || "",
          supplierType: d.supplierType || "any",
          quoteDeadlineDate: d.quoteDeadlineAt ? new Date(d.quoteDeadlineAt * 1000).toISOString().slice(0, 10) : "",
          complianceFlags: d.compliance && Array.isArray(d.compliance.flags) ? (d.compliance.flags as string[]) : [],
          complianceNote: d.compliance && typeof d.compliance.note === "string" ? d.compliance.note : "",
          authorizePublish: true,
          contactDisclosure: d.contactDisclosure || "org_only",
          categoryL1,
          categoryL2,
          categoryL3,
        }));
        setQaDeadlineDate(d.qaDeadlineAt ? new Date(d.qaDeadlineAt * 1000).toISOString().slice(0, 10) : "");
        setAttachments(d.attachments);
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

  /** 主表草稿落库（不含附件；附件只在显式保存/提交时上传） */
  const { persist, syncUrl } = useWizardAutosave({
    form, locale, recommendedMethod, decisionNote, advisorInputs,
    publishMode, qaDeadlineDate, loading, submitting, t, projectIdRef, hydratedRef,
    setProjectId, setSaveState, setSaveError, setLastSavedAt,
  });

  const { validateStep, onSubmit, onSaveDraft } = useWizardSubmit({
    form, derivedUgt, purchaseFiles, setPurchaseFiles, requirementFiles, setRequirementFiles,
    otherFiles, setOtherFiles, projectId, loadFailed,
    listConsistencyConfirmed, qaDeadlineDate, t,
    setProjectId, projectIdRef, persist, syncUrl, setStep, setError, setSubmitting,
    setNotice, setLastSavedAt, setSaveState, setSaveError, setAttachments, onSubmitted: props.onSubmitted,
  });

  useEffect(() => {
    setListConsistencyConfirmed(false);
  }, [purchaseFiles, requirementFiles, otherFiles, attachments]);

  const STEPS = [t("pc_step1"), t("pc_step2"), t("pc_step3"), t("pc_step4"), t("pc_step5"), t("pc_step6"), t("pc_step7")];
  const inputCls = "mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm";
  const labelCls = "text-sm font-semibold text-secondary-700";

  return {
    step,
    setStep,
    form,
    setForm,
    purchaseFiles,
    setPurchaseFiles,
    requirementFiles,
    setRequirementFiles,
    otherFiles,
    setOtherFiles,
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
    toggle,
    derivedUgt,
    recommendation,
    recommendedMethod,
    advisorInputs,
    countrySelectOptions,
    STEPS,
    inputCls,
    labelCls,
  };
}

export type WizardScope = ReturnType<typeof useWizardScope>;

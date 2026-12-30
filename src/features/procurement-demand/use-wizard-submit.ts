"use client";

/**
 * 向导提交（校验 → 建单/保存草稿 → 提交）
 *
 * @module features/procurement-demand/use-wizard-submit
 * @description 从 ProcurementWizard 拆出：六步校验、草稿保存（含附件）、
 *              正式提交与提交后跳转。只做编排，不持有 UI 状态。
 */
import { useRouter } from "next/navigation";
import { api } from "@/core/http";
import { validateWizardStep } from "./wizard-validation";
import { createProject, submitProject, type ProjectDetail } from "./api";
import type { FormState } from "./wizard-model";

export interface WizardSubmitParams {
  form: FormState;
  derivedUgt: string;
  purchaseFiles: File[];
  setPurchaseFiles: (files: File[]) => void;
  requirementFiles: File[];
  setRequirementFiles: (files: File[]) => void;
  otherFiles: File[];
  setOtherFiles: (files: File[]) => void;
  listConsistencyConfirmed: boolean;
  qaDeadlineDate: string;
  projectId: number | null;
  loadFailed: string;
  t: (key: string) => string;
  /** 保存/提交前写入项目 id 与 ref（自动保存与 URL 绑定同源） */
  setProjectId: (id: number) => void;
  projectIdRef: { current: number | null };
  persist: (pid: number) => Promise<void>;
  syncUrl: (pid: number) => void;
  setStep: (step: number) => void;
  setError: (message: string) => void;
  setSubmitting: (value: boolean) => void;
  setNotice: (message: string) => void;
  setLastSavedAt: (ts: number) => void;
  setSaveState: (state: "idle" | "saving" | "saved" | "error") => void;
  setSaveError: (message: string) => void;
  setAttachments: (updater: (prev: ProjectDetail["attachments"]) => ProjectDetail["attachments"]) => void;
  onSubmitted?: () => void;
}

export function useWizardSubmit(p: WizardSubmitParams) {
  const router = useRouter();
  const {
    form, derivedUgt, purchaseFiles, setPurchaseFiles, requirementFiles, setRequirementFiles,
    otherFiles, setOtherFiles, listConsistencyConfirmed, qaDeadlineDate,
    projectId, loadFailed, t,
    setProjectId, projectIdRef, persist, syncUrl, setStep, setError, setSubmitting,
    setNotice, setLastSavedAt, setSaveState, setSaveError, setAttachments, onSubmitted,
  } = p;
  const validateStep = (index: number): string =>
    validateWizardStep(index, { form, derivedUgt, qaDeadlineDate }, t);

  const saveDraft = async (): Promise<number | null> => {
    let pid = projectId;
    if (!pid) {
      const created = await createProject();
      pid = created.id;
      setProjectId(pid);
      projectIdRef.current = pid;
    }
    await persist(pid);
    const groups = [
      { kind: "purchase_list", files: purchaseFiles, clear: setPurchaseFiles },
      { kind: "requirement", files: requirementFiles, clear: setRequirementFiles },
      { kind: "other", files: otherFiles, clear: setOtherFiles },
    ] as const;
    for (const group of groups) {
      for (const f of group.files) {
        const fd = new FormData();
        fd.append("file", f);
        fd.append("kind", group.kind);
        const uploaded = await api<{ id: number; fileUrl: string }>(`/api/procurement/projects/${pid}/attachments`, {
          method: "POST",
          body: fd,
        });
        setAttachments((prev) => [
          ...prev,
          {
            id: uploaded.id,
            versionNo: 0,
            kind: group.kind,
            filename: f.name,
            fileUrl: uploaded.fileUrl,
            fileHash: "",
            sizeBytes: f.size,
            uploadedAt: Math.floor(Date.now() / 1000),
            lotNo: "",
          },
        ]);
      }
      if (group.files.length > 0) group.clear([]);
    }
    return pid;
  };

  const onSubmit = async () => {
    if (loadFailed) return; // 回填失败时禁止提交：空表单提交会整包覆盖原有需求
    for (let i = 0; i < 6; i++) {
      const msg = validateStep(i);
      if (msg) { setStep(i); setError(msg); return; }
    }
    if (!listConsistencyConfirmed) {
      setStep(2);
      setError(t("pc_purchase_list_confirm_error"));
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const pid = await saveDraft();
      if (!pid) throw new Error(t("pc_err_generic"));
      await submitProject(pid, listConsistencyConfirmed);
      // 提交后仍停在同一发布页：由状态壳切到"授权书 + 核验进度"，不再跳设置中心
      if (onSubmitted) onSubmitted();
      else router.replace(`/rfq/${pid}/publish`);
    } catch (err) {
      const detail = (err as { detail?: { reason?: string } }).detail;
      setError((err as Error).message || t("pc_err_generic"));
      // 提交时被判定重复并已写入关联：刷新详情，让页面显示“已关联到已有需求”的说明。
      if (detail?.reason === "duplicate_requirement") onSubmitted?.();
      setSubmitting(false);
    }
  };

  const onSaveDraft = async (): Promise<number | null> => {
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const pid = await saveDraft();
      if (!pid) throw new Error(t("pc_err_generic"));
      setLastSavedAt(Date.now());
      setSaveState("saved");
      setSaveError("");
      setNotice(t("pc_save_draft_ok"));
      // 首次保存后绑定 URL；**不跳走**（填到一半被带到工作台是旧行为）
      syncUrl(pid);
      return pid;
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
      setSaveState("error");
      setSaveError((err as Error).message || t("pc_err_generic"));
      return null;
    } finally {
      setSubmitting(false);
    }
  };

  return { validateStep, saveDraft, onSubmit, onSaveDraft };
}

"use client";

/**
 * 向导自动保存（持久化副作用层）
 *
 * @module features/procurement-demand/use-wizard-autosave
 * @description 从 ProcurementWizard 拆出：表单 → 项目 PATCH 映射、主表/明细落库、
 *              URL 绑定与 1.5s 防抖自动保存（首次保存顺带建单）。
 */
import { useCallback, useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import { api } from "@/core/http";
import { EVAL_TEMPLATE_PRESET_70_30 } from "@/shared/constants/procurement";
import { buildProjectPatch } from "./wizard-patch";
import { createProject, patchProject, replaceItems, type ItemDraft } from "./api";
import { certRequirementsText } from "./lot-cert-text";
import type { FormState, ItemRow, LotMeta } from "./wizard-model";

export interface WizardAutosaveParams {
  form: FormState;
  items: ItemRow[];
  /** 标包元信息：key = lotNo；没有则回退 title=lotNo */
  lotMeta: Record<string, LotMeta>;
  locale: string;
  derivedUgt: string;
  recommendedMethod: string;
  decisionNote: string;
  advisorInputs: unknown;
  publishMode: string;
  qaDeadlineDate: string;
  /** 国家行业代理板块 id：创建草稿时一并写入主表来源字段 */
  agentBoardId?: string;
  loading: boolean;
  submitting: boolean;
  t: (key: string) => string;
  projectIdRef: MutableRefObject<number | null>;
  hydratedRef: MutableRefObject<boolean>;
  setProjectId: (id: number) => void;
  setSaveState: (state: "idle" | "saving" | "saved" | "error") => void;
  setSaveError: (message: string) => void;
  setLastSavedAt: (ts: number) => void;
}

export function useWizardAutosave(p: WizardAutosaveParams) {
  const {
    form, items, lotMeta, locale, derivedUgt, recommendedMethod, decisionNote, advisorInputs,
    publishMode, qaDeadlineDate, agentBoardId, loading, submitting, t, projectIdRef, hydratedRef,
    setProjectId, setSaveState, setSaveError, setLastSavedAt,
  } = p;
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoBusy = useRef(false);
  const buildPatch = useCallback(() => buildProjectPatch(form, locale), [form, locale]);
  const persist = useCallback(async (pid: number) => {
    await patchProject(pid, buildPatch());
    // 方式判定与采购规则随存随落（fire-and-forget：失败不阻断草稿保存，
    // 提交时会合成 passthrough 判定兜底；偏离推荐未填理由时判定暂缓、UI 有提示）
    void api(`/api/procurement/projects/${pid}/method-decision`, {
      method: "POST",
      body: {
        buyerMethod: form.method,
        buyerNote: form.method !== recommendedMethod ? decisionNote.trim() || null : null,
        inputs: advisorInputs,
      },
    }).catch(() => undefined);
    void api(`/api/procurement/projects/${pid}/tender-config`, {
      method: "PUT",
      body: {
        publishMode,
        ...(form.method === "rfp" ? { evalTemplate: EVAL_TEMPLATE_PRESET_70_30 } : {}),
        ...(form.method === "itb" && qaDeadlineDate
          ? { qaDeadlineAt: Math.floor(new Date(`${qaDeadlineDate}T23:59:59+08:00`).getTime() / 1000) }
          : {}),
      },
    }).catch(() => undefined);
    const filled = items.filter((it) => it.nameZh.trim());
    const lotNos = [...new Set(filled.map((it) => it.lotNo.trim()).filter(Boolean))];
    await replaceItems(
      pid,
      lotNos.map((no) => ({
        lotNo: no,
        title: lotMeta[no]?.title?.trim() || no,
        scopeNote: lotMeta[no]?.scopeNote?.trim() || undefined,
        qualificationRequirements: certRequirementsText(lotMeta[no]?.qualificationRequirementsJson) || undefined,
        qualificationRequirementsJson: lotMeta[no]?.qualificationRequirementsJson ?? [],
        technicalRequirements: lotMeta[no]?.technicalRequirements?.trim() || undefined,
        acceptanceMethod: lotMeta[no]?.acceptanceMethod?.trim() || undefined,
        warrantyTerms: lotMeta[no]?.warrantyTerms?.trim() || undefined,
        deliveryDays: lotMeta[no]?.deliveryDays?.trim() ? Number(lotMeta[no].deliveryDays) : undefined,
        deliveryNote: lotMeta[no]?.deliveryNote?.trim() || undefined,
        awardMethod: lotMeta[no]?.awardMethod?.trim() || undefined,
        awardNote: lotMeta[no]?.awardNote?.trim() || undefined,
      })),
      filled.map<ItemDraft>((it) => ({
        lotNo: it.lotNo.trim() || undefined,
        nameZh: it.nameZh.trim(),
        spec: it.spec.trim() || undefined,
        quantity: it.quantity === "" ? undefined : Number(it.quantity),
        qtyUnit: it.qtyUnit || "件",
        ugtCode: derivedUgt || undefined,
        alternativesAllowed: it.alternativesAllowed,
      })),
    );
  }, [buildPatch, items, lotMeta, derivedUgt, form.method, recommendedMethod, decisionNote, advisorInputs, publishMode, qaDeadlineDate]);

  /**
   * 把"新建草稿的 id"写进 URL（/rfq/{id}/publish），让刷新 / 换设备能续填。
   * 用 history.replaceState 而不是 router.replace：后者会让 Next 重渲染路由、
   * 卸载正在输入的表单（丢焦点、丢未落库的本地状态）。
   */
  const syncUrl = useCallback((pid: number) => {
    if (typeof window === "undefined") return;
    const target = agentBoardId
      ? `/rfq?agentBoard=${encodeURIComponent(agentBoardId)}&id=${pid}`
      : `/rfq/${pid}/publish`;
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState(null, "", target);
    }
  }, [agentBoardId]);

  // 自动保存：有内容即防抖保存；新建时首次保存顺带建单。失败必须可见（可手动保存重试）。
  useEffect(() => {
    if (loading || submitting) return;
    if (!hydratedRef.current) return;
    const hasContent = form.titleZh.trim().length > 0 || items.some((it) => it.nameZh.trim());
    if (!hasContent) return;
    if (autoTimer.current) clearTimeout(autoTimer.current);
    autoTimer.current = setTimeout(() => {
      void (async () => {
        if (autoBusy.current) return;
        autoBusy.current = true;
        setSaveState("saving");
        try {
          let pid = projectIdRef.current;
          if (!pid) {
            const created = await createProject(agentBoardId);
            pid = created.id;
            projectIdRef.current = pid;
            setProjectId(pid);
            // 首次建单立刻绑定 URL：刷新/换设备回来能续填，不再每次都建新空草稿
            syncUrl(pid);
          }
          await persist(pid);
          setLastSavedAt(Date.now());
          setSaveState("saved");
          setSaveError("");
        } catch (err) {
          // 失败不打断输入，但必须可见——尤其"未登记采购主体时建单必然 400"这类，旧实现静默吞掉
          setSaveState("error");
          setSaveError((err as Error).message || t("pc_err_generic"));
        } finally {
          autoBusy.current = false;
        }
      })();
    }, 1500);
    return () => {
      if (autoTimer.current) clearTimeout(autoTimer.current);
    };
  }, [form, items, loading, submitting, persist, syncUrl, t, hydratedRef, projectIdRef, setLastSavedAt, setProjectId, setSaveError, setSaveState, agentBoardId]);
  return { buildPatch, persist, syncUrl };
}

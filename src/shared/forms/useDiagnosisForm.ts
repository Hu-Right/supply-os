/**
 * 诊断 v2 表单状态机（三个入口共用的唯一提交器）
 * Diagnosis (v2) form state machine — the single submitter shared by all entries
 *
 * @module shared/forms/useDiagnosisForm
 * @description v1 的三个入口各抄了一份 12 条 if 校验和一份 14 键 label 映射，且已经漂移
 *              （两处把选填官网留空写成字面量 "https://"）。这里只留一份状态机：
 *              题目与必填规则全部来自 DIAGNOSIS_FIELDS 常量，加题删题不改本文件。
 *              客户端校验只是体验（少一次往返），**权威校验在服务端 validators/diagnosis.ts**。
 */
import { useCallback, useMemo, useState } from "react";
import {
  DIAGNOSIS_V3_FIELDS,
  DIAGNOSIS_V3_FORM_FIELDS,
  diagnosisV3Progress,
  isDiagnosisV3Required,
} from "@/shared/constants/diagnosis-v3";
import { EC_FORBIDDEN, EC_DIAGNOSIS_ENTITY_NOT_FOUND } from "@/shared/constants/api";
import { filterTargetMarkets } from "@/shared/constants/diagnosis-dimensions";
import {
  findSimilarCompanies,
  submitDiagnosis,
  type DiagnosisAnswers,
  type DiagnosisCandidate,
  type DiagnosisSubmitResult,
} from "@/shared/api/diagnosis";
import { ApiError } from "@/core/http";
import { emitAppEvent } from "@/core/events";
import { usePersistedFormState } from "@/shared/hooks/usePersistedFormState";

export interface DiagnosisFormState {
  company: string;
  /** 已确认的主体；null 表示未确认（提交时由服务端按公司名精确命中；2026-11-11 起不再建档，命中不了直接拒绝） */
  supplierId: number | null;
  answers: DiagnosisAnswers;
}

function emptyAnswers(): DiagnosisAnswers {
  const answers: DiagnosisAnswers = {};
  for (const field of DIAGNOSIS_V3_FIELDS) {
    if (field.source === "derived") continue;
    answers[field.key] = field.kind === "multi" ? [] : "";
  }
  return answers;
}

export const INITIAL_DIAGNOSIS_FORM: DiagnosisFormState = {
  company: "",
  supplierId: null,
  answers: emptyAnswers(),
};

/** 错误要么是 i18n 键（本地可判定的），要么是服务端返回的中文提示 */
export interface DiagnosisFormError {
  i18nKey?: string;
  message?: string;
  /** 未作答的单选题 key，供组件定位到具体题目 */
  missing?: string[];
}

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function useDiagnosisForm() {
  const [form, setForm, clearDraft] = usePersistedFormState<DiagnosisFormState>(
    "draft:supplier_diagnosis",
    INITIAL_DIAGNOSIS_FORM,
    { ttlMs: DRAFT_TTL_MS },
  );

  const [candidates, setCandidates] = useState<DiagnosisCandidate[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [noMatch, setNoMatch] = useState(false);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<DiagnosisFormError | null>(null);
  const [result, setResult] = useState<DiagnosisSubmitResult | null>(null);

  /**
   * 目标市场按在册市场过滤（CN 已下线，见 ADR-0028）：历史草稿/已存记录里的 CN
   * 不回显、不计入必答进度、也不会随提交发出去——否则服务端按 invalid 400 拒绝，
   * 用户看到的是一个无法勾选也无法取消的"幽灵选项"。
   */
  const effectiveAnswers = useMemo<DiagnosisAnswers>(
    () => ({ ...form.answers, target_markets: filterTargetMarkets(form.answers.target_markets) }),
    [form.answers],
  );

  const setAnswer = useCallback(
    (key: string, value: string) =>
      setForm((prev) => ({ ...prev, answers: { ...prev.answers, [key]: value } })),
    [setForm],
  );

  const toggleMulti = useCallback(
    (key: string, value: string) =>
      setForm((prev) => {
        const current = (prev.answers[key] as string[]) ?? [];
        const next = current.includes(value) ? current.filter((x) => x !== value) : [...current, value];
        return { ...prev, answers: { ...prev.answers, [key]: next } };
      }),
    [setForm],
  );

  /** 主体未确认前，公司名一旦改动就作废旧候选，避免"看着 A 的档案、提交成 B 的主体" */
  const setCompany = useCallback(
    (value: string) => {
      setForm((prev) => ({ ...prev, company: value, supplierId: null }));
      setCandidates([]);
      setNoMatch(false);
    },
    [setForm],
  );

  const checkCompany = useCallback(async () => {
    const name = form.company.trim();
    if (name.length < 2) {
      setError({ i18nKey: "diagErrCompanyTooShort" });
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const list = await findSimilarCompanies(name);
      if (list.length === 0) {
        setNoMatch(true);
        setDialogOpen(false);
      } else {
        setCandidates(list);
        setDialogOpen(true);
      }
    } catch (err) {
      setError({ message: err instanceof ApiError && err.message ? err.message : "network" , i18nKey: err instanceof ApiError && err.message ? undefined : "diagErrorNetwork" });
    } finally {
      setChecking(false);
    }
  }, [form.company]);

  const confirmCandidate = useCallback(
    (candidate: DiagnosisCandidate) => {
      setForm((prev) => ({ ...prev, company: candidate.company, supplierId: candidate.supplierId }));
      setNoMatch(false);
      setDialogOpen(false);
    },
    [setForm],
  );

  /** 绑定主体预填（诊断页自动带入）：与 confirmCandidate 同一写入口，只带主体两件套 */
  const prefillSubject = useCallback(
    (subject: { company: string; supplierId: number }) => {
      setForm((prev) => ({ ...prev, company: subject.company, supplierId: subject.supplierId }));
      setNoMatch(false);
    },
    [setForm],
  );

  /** "不是我的公司"：不锁主体回表单，用户改公司名重查（2026-11-11 起不再有建档兜底，库里没有就是没有） */
  const declareNotMine = useCallback(() => {
    setForm((prev) => ({ ...prev, supplierId: null }));
    setCandidates([]);
    setNoMatch(true);
    setDialogOpen(false);
  }, [setForm]);

  /** 客户端预检：单选题必答；多选只有显式 required 的（目标市场）才要求至少选一项 */
  const missingRequired = useMemo(
    () =>
      DIAGNOSIS_V3_FORM_FIELDS.filter((f) => {
        const value = effectiveAnswers[f.key];
        if (!isDiagnosisV3Required(f)) return false;
        if (f.kind === "single") return !String(value ?? "").trim();
        return !Array.isArray(value) || value.length === 0;
      }).map((f) => f.key),
    [effectiveAnswers],
  );

  /** 必答题完成进度（能力题选答，不计入分母） */
  const progress = useMemo(() => diagnosisV3Progress(effectiveAnswers), [effectiveAnswers]);

  const submit = useCallback(async () => {
    if (form.company.trim().length < 2) {
      setError({ i18nKey: "diagErrCompanyTooShort" });
      return;
    }
    if (missingRequired.length > 0) {
      setError({ i18nKey: "diagErrMissingAnswers", missing: missingRequired });
      // 迷路兜底（顶部进度条已移除）：滚动定位到第一道未答题。
      // 锚点用 `diag-field-*`（FieldBlock 整块）：单选/多选没有原生 input，
      // 过去找 `diag-<key>` 只有文本框才有，等于对大多数题静默不滚。
      setTimeout(() => {
        document
          .getElementById(`diag-field-${missingRequired[0]}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 60);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const data = await submitDiagnosis({
        companyName: form.company.trim(),
        supplierId: form.supplierId,
        answers: effectiveAnswers,
      });
      setResult(data);
      clearDraft();
      // 通知全局订阅者（如右下角 DiagnosisGuideCard）即时重取，卡片当场退场不用等刷新；
      // localStorage 标记供其他标签页通过 storage 事件同步（同页事件不会跨标签）。
      emitAppEvent("supply-os:diagnosis-changed");
      try {
        localStorage.setItem("supply-os:diagnosis-updated", String(Date.now()));
      } catch {
        /* 隐私模式/配额异常时静默：至少同页事件已派发 */
      }
      return data;
    } catch (err) {
      // 主体未收录（40060，建档已关闭）：点亮主体确认区的「去企业信息页收录」引导块
      if (err instanceof ApiError && err.code === EC_DIAGNOSIS_ENTITY_NOT_FOUND) {
        setNoMatch(true);
      }
      setError({
        // 写权闸口 403（有主主体非归属人）走本地化文案；其余服务端错误直出中文提示
        i18nKey:
          err instanceof ApiError && err.code === EC_FORBIDDEN
            ? "diagErrSubjectClaimed"
            : err instanceof ApiError && err.message
              ? undefined
              : "diagErrorNetwork",
        message: err instanceof ApiError && err.message ? err.message : "",
      });
      return null;
    } finally {
      setSubmitting(false);
    }
  }, [effectiveAnswers, form.company, form.supplierId, missingRequired, clearDraft]);

  /** 载入已有诊断做修改（规范 N5：改的是同一条，不是再建一条） */
  const loadForEdit = useCallback(
    (payload: { company: string; supplierId: number; answers: DiagnosisAnswers }) => {
      setForm({
        company: payload.company,
        supplierId: payload.supplierId,
        answers: {
          ...emptyAnswers(),
          ...payload.answers,
          // 下线市场（CN）不回显：留着它会出现"已选但看不到、也取消不掉"的幽灵项
          target_markets: filterTargetMarkets(payload.answers.target_markets),
        },
      });
      setResult(null);
      setError(null);
      setNoMatch(false);
      setCandidates([]);
    },
    [setForm],
  );

  return {
    form,
    setCompany,
    setAnswer,
    toggleMulti,
    candidates,
    dialogOpen,
    noMatch,
    checking,
    submitting,
    error,
    result,
    missingRequired,
    progress,
    checkCompany,
    confirmCandidate,
    prefillSubject,
    declareNotMine,
    closeDialog: () => setDialogOpen(false),
    submit,
    loadForEdit,
    clearDraft,
    reset: () => { setForm(INITIAL_DIAGNOSIS_FORM); setResult(null); setError(null); setNoMatch(false); },
  };
}

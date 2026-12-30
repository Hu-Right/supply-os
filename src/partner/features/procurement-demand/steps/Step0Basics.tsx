"use client";

/**
 * 基础信息 + 采购方式
 *
 * @module features/procurement-demand/steps/Step0Basics
 * @description 第一屏只放两件事：需求是什么、按什么方式采购。
 *              项目名称单列、背景独立、采购方式用卡片而不是一排同名按钮；
 *              判定问卷收进「高级判定」，默认只给推荐结论。
 */
import { useLayoutEffect, useRef, type ChangeEvent } from "react";
import { FieldHintTooltip, Select } from "@/partner/shared/ui";
import {
  AWARD_METHOD_BY_METHOD,
  PROCUREMENT_METHOD_AVAILABLE,
  SEALED_BY_METHOD,
} from "@/partner/shared/constants/procurement";
import {
  PROCUREMENT_BACKGROUND_MAX_LENGTH,
  PROCUREMENT_USAGE_ENV_MAX_LENGTH,
} from "@/partner/shared/constants/procurement-text-limits";
import {
  METHOD_OPTIONS,
  OBJECT_OPTIONS,
  PURPOSE_OPTIONS,
} from "../wizard-model";
import type { WizardScope } from "../use-wizard-scope";

export function Step0Basics({ scope }: { scope: WizardScope }) {
  const {
    form, field, t, toggle, decisionNote, setDecisionNote,
    advisorEval, setAdvisorEval, advisorCycle, setAdvisorCycle,
    advisorAdvanced, setAdvisorAdvanced, advisorSpec, setAdvisorSpec,
    advisorPre, setAdvisorPre, advisorRule, setAdvisorRule,
    publishMode, setPublishMode,
    recommendation, recommendedMethod,
  } = scope;

  return (
    <div className="grid gap-6">
      <section className="grid gap-4">
        <label className={labelCls}>
          <span className="flex items-center gap-1">
            {t("pc_titleZh")} <span className="text-rose-500">*</span>
          </span>
          <input
            value={form.titleZh}
            onChange={(e) => field("titleZh", e.target.value)}
            placeholder={t("pc_titleZh_ph")}
            className={inputCls}
          />
        </label>

        <label className={labelCls}>
          <span className="flex items-center gap-1.5">
            {t("pc_background")}
            <span className="text-rose-500">*</span>
            <FieldHintTooltip label={t("pc_background")} content={t("pc_background_hint")} />
          </span>
          <AutoGrowTextarea
            value={form.background}
            onChange={(e) => field("background", e.target.value)}
            rows={3}
            maxLength={PROCUREMENT_BACKGROUND_MAX_LENGTH}
            placeholder={t("pc_background_ph")}
          />
          <span className="justify-self-end text-[11px] font-normal text-secondary-400">
            {form.background.length}/{PROCUREMENT_BACKGROUND_MAX_LENGTH}
          </span>
        </label>

        <label className={labelCls}>
          <span className="flex items-center gap-1.5">
            {t("pc_usageEnv")}
            <FieldHintTooltip label={t("pc_usageEnv")} content={t("pc_usageEnv_hint")} />
          </span>
          <AutoGrowTextarea
            value={form.usageEnv}
            onChange={(e) => field("usageEnv", e.target.value)}
            rows={2}
            maxLength={PROCUREMENT_USAGE_ENV_MAX_LENGTH}
            placeholder={t("pc_usageEnv_ph")}
          />
          <span className="justify-self-end text-[11px] font-normal text-secondary-400">
            {form.usageEnv.length}/{PROCUREMENT_USAGE_ENV_MAX_LENGTH}
          </span>
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelCls}>
            <span className="flex items-center gap-1">
              {t("pc_purpose")} <span className="text-rose-500">*</span>
            </span>
            <Select value={form.purpose} onChange={(e) => field("purpose", e.target.value)} className={inputCls}>
              {PURPOSE_OPTIONS.map((p) => <option key={p} value={p}>{t(`pc_purpose_${p}`)}</option>)}
            </Select>
          </label>
          <label className={labelCls}>
            {t("pc_internalNo")}
            <input
              value={form.internalProjectNo}
              onChange={(e) => field("internalProjectNo", e.target.value)}
              placeholder={t("pc_internalNo_ph")}
              className={inputCls}
            />
          </label>
        </div>

        <div className={labelCls}>
          <span className="flex items-center gap-1">
            {t("pc_objectTypes")} <span className="text-rose-500">*</span>
          </span>
          <div className="mt-1 flex flex-wrap gap-2">
            {OBJECT_OPTIONS.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => field("objectTypes", toggle(form.objectTypes, o))}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  form.objectTypes.includes(o)
                    ? "border-teal-600 bg-teal-50 text-teal-700"
                    : "border-secondary-300 text-secondary-600 hover:border-secondary-400"
                }`}
              >
                {t(`pc_obj_${o}`)}
              </button>
            ))}
          </div>
        </div>

        <label className={labelCls}>
          <span className="flex items-center gap-1.5">
            {t("pc_otherNotes")}
            <FieldHintTooltip label={t("pc_otherNotes")} content={t("pc_otherNotes_hint")} />
          </span>
          <textarea
            value={form.otherNotes}
            onChange={(e) => field("otherNotes", e.target.value)}
            rows={2}
            placeholder={t("pc_otherNotes_ph")}
            className={inputCls}
          />
        </label>
      </section>

      <details className="rounded-xl border border-secondary-200 bg-white">
        <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-secondary-600">
          {t("pc_section_method")}
        </summary>
        <section className="grid gap-4 border-t border-secondary-100 px-4 py-4">

        <div className="rounded-xl border border-teal-100 bg-teal-50/50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-teal-700">
              {t("pc_method_recommended")}：{t(`pc_method_${recommendedMethod}`)}
            </span>
            {recommendation.reasonKeys.slice(0, 2).map((k) => (
              <span key={k} className="text-xs text-teal-700">{t(k)}</span>
            ))}
            {recommendedMethod !== form.method && PROCUREMENT_METHOD_AVAILABLE.includes(recommendedMethod) && (
              <button
                type="button"
                onClick={() => field("method", recommendedMethod)}
                className="ml-auto rounded-lg border border-teal-600 bg-white px-2.5 py-1 text-xs font-semibold text-teal-700"
              >
                {t("pc_method_adopt")}
              </button>
            )}
          </div>
          {recommendation.missingKeys.length > 0 && (
            <p className="mt-2 text-xs text-amber-700">
              {t("pc_method_missing_prefix")}
              {recommendation.missingKeys.map((k) => t(k)).join("；")}
            </p>
          )}
        </div>

        <div className="divide-y divide-secondary-100 overflow-hidden rounded-lg border border-secondary-200">
          {METHOD_OPTIONS.map((m) => {
            const available = PROCUREMENT_METHOD_AVAILABLE.includes(m);
            const active = form.method === m;
            return (
              <label
                key={m}
                className={`flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors ${
                  active ? "bg-teal-50/60" : available ? "bg-white hover:bg-secondary-50" : "cursor-not-allowed bg-secondary-50 opacity-60"
                }`}
              >
                <input
                  type="radio"
                  name="procurement-method"
                  checked={active}
                  disabled={!available}
                  onChange={() => field("method", m)}
                  className="mt-1"
                />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-secondary-800">
                    {t(`pc_method_${m}`)}
                    {recommendedMethod === m && (
                      <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-700">
                        {t("pc_method_recommended")}
                      </span>
                    )}
                    {!available && (
                      <span className="rounded bg-secondary-200 px-1.5 py-0.5 text-[10px] font-semibold text-secondary-600">
                        {t("pc_method_coming_soon")}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-secondary-500">
                    {t(`pc_method_${m}_desc`)}
                  </span>
                </span>
              </label>
            );
          })}
        </div>

        {PROCUREMENT_METHOD_AVAILABLE.includes(form.method) && form.method !== recommendedMethod && (
          <label className={labelCls}>
            {t("pc_advisor_note")}
            <input
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder={t("pc_advisor_note_ph")}
              className={inputCls}
            />
          </label>
        )}

        <div className="rounded-xl border border-secondary-200 bg-secondary-50/50 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-secondary-600">{t("pc_rules")}</span>
            <FieldHintTooltip label={t("pc_rules")} content={t("pc_rules_hint")} />
            <span className="ml-auto text-secondary-500">
              {t("pc_rule_sealed")}：{SEALED_BY_METHOD[form.method] === false ? t("pc_no") : t("pc_yes")}
            </span>
            <span className="text-secondary-500">
              {t("pc_rule_award")}：{t(`pc_award_${AWARD_METHOD_BY_METHOD[form.method] ?? "lowest_price"}`)}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-secondary-600">{t("pc_rule_publish_mode")}</span>
            {(["public"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPublishMode(p)}
                className={`rounded-lg border px-2.5 py-1 font-semibold ${
                  publishMode === p
                    ? "border-teal-600 bg-teal-50 text-teal-700"
                    : "border-secondary-300 text-secondary-600"
                }`}
              >
                {t(`pc_publish_${p}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-secondary-200 bg-white">
          <button
            type="button"
            onClick={() => setAdvisorAdvanced(!advisorAdvanced)}
            className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-semibold text-secondary-600"
          >
            {t("pc_advisor_toggle")}
            <span className="text-secondary-400">{advisorAdvanced ? "−" : "+"}</span>
          </button>
          {advisorAdvanced && (
            <div className="grid gap-3 border-t border-secondary-100 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-secondary-600">{t("pc_advisor_eval")}</span>
                {(["lowest", "scored", "intent"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setAdvisorEval(m)}
                    className={`rounded-lg border px-2.5 py-1 font-semibold ${
                      advisorEval === m ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"
                    }`}
                  >
                    {t(`pc_advisor_eval_${m}`)}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-secondary-600">{t("pc_advisor_cycle")}</span>
                {(["once", "recurring"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAdvisorCycle(c)}
                    className={`rounded-lg border px-2.5 py-1 font-semibold ${
                      advisorCycle === c ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"
                    }`}
                  >
                    {t(`pc_advisor_cycle_${c}`)}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-secondary-600">{t("pc_advisor_spec")}</span>
                {(["clear", "partial", "unclear"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setAdvisorSpec(s)}
                    className={`rounded-lg border px-2.5 py-1 font-semibold ${
                      advisorSpec === s ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"
                    }`}
                  >
                    {t(`pc_advisor_spec_${s}`)}
                  </button>
                ))}
                <span className="ml-2 font-semibold text-secondary-600">{t("pc_advisor_pre")}</span>
                {(["no", "yes"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAdvisorPre(v === "yes")}
                    className={`rounded-lg border px-2.5 py-1 font-semibold ${
                      advisorPre === (v === "yes") ? "border-teal-600 bg-teal-50 text-teal-700" : "border-secondary-300 text-secondary-600"
                    }`}
                  >
                    {v === "yes" ? t("pc_yes") : t("pc_no")}
                  </button>
                ))}
              </div>
              <label className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-secondary-600">{t("pc_advisor_rule")}</span>
                <input
                  value={advisorRule}
                  onChange={(e) => setAdvisorRule(e.target.value)}
                  placeholder={t("pc_advisor_rule_ph")}
                  className="min-w-[200px] flex-1 rounded-lg border border-secondary-300 px-2.5 py-1"
                />
              </label>
            </div>
          )}
        </div>
        </section>
      </details>
    </div>
  );
}

const labelCls = "grid gap-1 text-xs font-semibold text-secondary-600";
const inputCls = "w-full rounded-lg border border-secondary-300 bg-white px-3 py-2 text-sm font-normal text-secondary-800 outline-none transition-colors focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

/** 多行输入随内容自动增高；去掉拖拽伸缩手柄和内部滚动条。 */
function AutoGrowTextarea({
  value,
  onChange,
  rows,
  maxLength,
  placeholder,
}: {
  value: string;
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  rows: number;
  maxLength: number;
  placeholder: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const grow = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    };
    grow();
    window.addEventListener("resize", grow);
    return () => window.removeEventListener("resize", grow);
  }, [value]);

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={onChange}
      rows={rows}
      maxLength={maxLength}
      placeholder={placeholder}
      className={`${inputCls} resize-none overflow-hidden`}
    />
  );
}

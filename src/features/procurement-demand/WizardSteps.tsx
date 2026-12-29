"use client";

/**
 * 采购公告单页表单
 *
 * @module features/procurement-demand/WizardSteps
 * @description 对齐公告章节：顶部固定发布规则，左侧章节锚点，右侧所有字段同页展示。
 *              不再用上一步/下一步。提交前仍强制确认供应商视角预览。
 */
import { useEffect, useState } from "react";
import { Modal } from "@/shared/ui";
import type { WizardScope } from "./use-wizard-scope";
import { Step0Basics } from "./steps/Step0Basics";
import { Step1Category } from "./steps/Step1Category";
import { Step2Items } from "./steps/Step2Items";
import { Step3Budget } from "./steps/Step3Budget";
import { Step4Delivery } from "./steps/Step4Delivery";
import { Step5Confirm } from "./steps/Step5Confirm";

const SECTION_IDS = [
  "rfq-form-section-0",
  "rfq-form-section-1",
  "rfq-form-section-2",
  "rfq-form-section-3",
  "rfq-form-section-4",
  "rfq-form-section-5",
  "rfq-form-section-6",
] as const;

export function WizardSteps({ scope }: { scope: WizardScope }) {
  const {
    step, setStep, t, error, setError, submitting, loadFailed, setReloadKey,
    onSaveDraft, onSubmit, saveState, saveError, lastSavedAt, notice, loading,
    STEPS, form, items, lotMeta, projectId, qaDeadlineDate,
  } = scope;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewChecked, setPreviewChecked] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);

  useEffect(() => {
    if (!error) return;
    document.getElementById(SECTION_IDS[step])?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [error, step]);

  const openPreview = async () => {
    // 先同步开空白页，避免 await 之后被浏览器弹窗拦截
    const win = window.open("", "_blank");
    setPreviewBusy(true);
    const pid = await onSaveDraft();
    setPreviewBusy(false);
    if (pid) {
      if (win) {
        win.opener = null;
        win.location.href = `/rfq/${pid}/preview`;
      } else {
        window.open(`/rfq/${pid}/preview`, "_blank", "noopener,noreferrer");
      }
    } else {
      win?.close();
    }
  };

  if (loading) {
    return <div className="py-10 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;
  }

  if (loadFailed) {
    return (
      <div className="rounded-xl border border-secondary-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-secondary-700">{t("pc_load_failed")}</p>
        <p className="mt-1 break-all text-xs text-secondary-400">{loadFailed}</p>
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="mt-4 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
        >
          {t("pc_retry")}
        </button>
      </div>
    );
  }

  const itemCount = items.filter((it) => it.nameZh.trim()).length;
  const lotCount = Object.keys(lotMeta).filter((no) => no.trim()).length;
  const sections = [
    { id: SECTION_IDS[0], title: STEPS[0], Body: Step0Basics },
    { id: SECTION_IDS[1], title: STEPS[1], Body: Step1Category },
    { id: SECTION_IDS[2], title: STEPS[2], Body: Step2Items },
    { id: SECTION_IDS[3], title: STEPS[3], Body: Step3Budget },
    { id: SECTION_IDS[4], title: STEPS[4], Body: Step4Delivery },
    { id: SECTION_IDS[5], title: STEPS[5], Body: Step5Confirm },
  ];

  return (
    <div className="overflow-hidden rounded-xl border border-secondary-200 bg-white shadow-sm">
      <header className="border-b border-secondary-200 px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-secondary-100 px-1.5 py-0.5 text-[10px] font-bold text-secondary-500">
                {t("pc_doc_draft")}
              </span>
              <span className="text-[11px] text-secondary-400">{t("pc_doc_items", { count: itemCount })}</span>
              <span className="text-[11px] text-secondary-400">{t("pc_doc_lots", { count: lotCount })}</span>
            </div>
            <h2 className="mt-1 truncate text-lg font-extrabold text-secondary-900">
              {form.titleZh.trim() || t("pc_doc_untitled")}
            </h2>
            <p className="mt-0.5 text-xs text-secondary-500">
              {t(`pc_method_${form.method}`)}
              {form.quoteDeadlineDate ? ` · ${t("pc_quoteDeadline")} ${form.quoteDeadlineDate}` : ""}
            </p>
          </div>
          <span className={`text-[11px] ${saveState === "error" ? "font-semibold text-red-600" : "text-secondary-400"}`}>
            {saveState === "saving"
              ? t("pc_autosave_saving")
              : saveState === "error"
                ? t("pc_autosave_error")
                : lastSavedAt
                  ? `${t("pc_autosave_saved")} ${new Date(lastSavedAt).toLocaleTimeString()}`
                  : t("pc_autosave_hint")}
          </span>
        </div>
      </header>

      <div className="border-b border-secondary-100 bg-teal-50/40 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-xs font-bold text-secondary-700">{t("pc_publish_rules_title")}</span>
          <span className="text-[11px] text-secondary-500">{t("pc_form_one_page_hint")}</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[
            t(`pc_method_${form.method}`),
            t("pc_rule_public_scope"),
            t("pc_rule_eval_lowest"),
            t("pc_rule_doc_access"),
            t("pc_rule_submit_online"),
            t("pc_rule_open_online"),
          ].map((rule) => (
            <span key={rule} className="rounded-full border border-teal-100 bg-white px-2.5 py-1 text-[11px] text-secondary-600">
              {rule}
            </span>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-[190px_minmax(0,1fr)]">
        <nav className="flex gap-1 overflow-x-auto border-b border-secondary-100 bg-secondary-50/40 p-2 lg:sticky lg:top-4 lg:block lg:h-fit lg:border-b-0 lg:border-r lg:p-3">
          {STEPS.map((label, i) => (
            <a
              key={label}
              href={`#${SECTION_IDS[i]}`}
              onClick={() => { setStep(i); setError(""); }}
              className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-left text-xs font-semibold transition-colors lg:mb-1 lg:block lg:w-full ${
                step === i
                  ? "bg-white text-teal-700 shadow-xs ring-1 ring-secondary-200"
                  : "text-secondary-500 hover:bg-white/70"
              }`}
            >
              <span className={`mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${
                step === i ? "bg-teal-600 text-white" : "bg-secondary-200 text-secondary-500"
              }`}>
                {i + 1}
              </span>
              {label}
            </a>
          ))}
        </nav>

        <div className="min-w-0">
          <div className="space-y-10 px-4 py-5 sm:px-6">
            {sections.map(({ id, title, Body }, index) => (
              <section key={id} id={id} className="scroll-mt-24">
                <div className="mb-4 flex items-center gap-2 border-b border-secondary-100 pb-2">
                  <span className="text-[11px] font-black text-teal-600">{String(index + 1).padStart(2, "0")}</span>
                  <h3 className="text-base font-extrabold text-secondary-900">{title}</h3>
                </div>
                <Body scope={scope} />
              </section>
            ))}

            <section id={SECTION_IDS[6]} className="scroll-mt-24">
              <div className="mb-4 flex items-center gap-2 border-b border-secondary-100 pb-2">
                <span className="text-[11px] font-black text-teal-600">07</span>
                <h3 className="text-base font-extrabold text-secondary-900">{STEPS[6]}</h3>
              </div>
              <div className="grid gap-2 rounded-xl border border-secondary-200 bg-secondary-50/40 p-4 text-xs leading-6 text-secondary-600">
                <div>{t("pc_ann_scope")}</div>
                <div>{t("pc_ann_period")}</div>
                <div>{t("pc_ann_doc_access")}</div>
                <div>{t("pc_ann_submission")}</div>
                <div>{t("pc_ann_opening")}</div>
                <div>{t("pc_ann_qa_deadline", { date: qaDeadlineDate || form.quoteDeadlineDate || "—" })}</div>
                <div>{t("pc_ann_contact")}</div>
              </div>
            </section>

            {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
            {saveState === "error" && saveError && (
              <div className="truncate text-xs text-red-600" title={saveError}>{saveError}</div>
            )}
            {notice && <div className="text-xs text-teal-700">{notice}</div>}
          </div>

          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-secondary-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onSaveDraft}
                className="rounded-lg border border-secondary-300 px-3 py-2 text-xs font-semibold text-secondary-600 hover:bg-secondary-50 disabled:opacity-50"
              >
                {t("pc_save_draft")}
              </button>
              {projectId && (
                <button
                  type="button"
                  disabled={previewBusy || submitting}
                  onClick={() => void openPreview()}
                  className="rounded-lg border border-teal-200 px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50"
                >
                  {previewBusy ? t("pc_autosave_saving") : t("pc_preview_supplier")}
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={submitting || !!loadFailed}
              onClick={() => { setPreviewChecked(false); setConfirmOpen(true); }}
              className="rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {submitting ? t("pc_submitting") : t("pc_submit_confirm")}
            </button>
          </div>
        </div>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => { if (!submitting) setConfirmOpen(false); }}
        title={t("pc_submit_review_title")}
        closeDisabled={submitting}
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-secondary-600">{t("pc_submit_review_body")}</p>
          {projectId && (
            <button
              type="button"
              disabled={previewBusy || submitting}
              onClick={() => void openPreview()}
              className="inline-block rounded-lg border border-teal-200 px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50"
            >
              {previewBusy ? t("pc_autosave_saving") : t("pc_submit_review_open")}
            </button>
          )}
          <label className="flex items-start gap-2 text-sm text-secondary-700">
            <input
              type="checkbox"
              checked={previewChecked}
              onChange={(e) => setPreviewChecked(e.target.checked)}
              className="mt-0.5"
            />
            {t("pc_submit_review_check")}
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
              className="rounded-lg border border-secondary-300 px-4 py-2 text-sm font-semibold text-secondary-600 disabled:opacity-50"
            >
              {t("pc_submit_review_cancel")}
            </button>
            <button
              type="button"
              disabled={!previewChecked || submitting}
              onClick={() => { setConfirmOpen(false); void onSubmit(); }}
              className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? t("pc_submitting") : t("pc_submit_review_ok")}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

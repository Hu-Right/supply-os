"use client";

/**
 * 采购文件与采购明细
 *
 * @module features/procurement-demand/steps/Step2Items
 * @description 采购清单附件优先；结构化报价明细不再要求用户填写。
 */
import { useState } from "react";
import { Download, HelpCircle } from "lucide-react";
import { downloadFile } from "@/core/http";
import { FieldHintTooltip, Popover, PopoverContent, PopoverTrigger, Select } from "@/shared/ui";
import { PROCUREMENT_ATTACHMENT_CHECKLIST } from "@/shared/constants/procurement-attachment-checklist";
import { isGeneratedProcurementKind, isRequirementAttachmentKind } from "@/shared/constants/procurement-attachments";
import { FileDropzone } from "../FileDropzone";
import { ATTACHMENT_KINDS } from "../wizard-model";
import type { WizardScope } from "../use-wizard-scope";

export function Step2Items({ scope }: { scope: WizardScope }) {
  const {
    files, setFiles, attachKind, setAttachKind, attachments,
    setError, t, locale, listConsistencyConfirmed, setListConsistencyConfirmed,
    form, projectId, onSaveDraft,
  } = scope;
  const [packBusy, setPackBusy] = useState<string | null>(null);
  const userAttachments = attachments.filter((a) => !isGeneratedProcurementKind(a.kind));
  const purchaseListReady =
    userAttachments.some((a) => a.kind === "purchase_list")
    || (files.length > 0 && attachKind === "purchase_list");
  const procurementFileReady =
    userAttachments.some((a) => isRequirementAttachmentKind(a.kind))
    || (files.length > 0 && isRequirementAttachmentKind(attachKind));
  const canGeneratePack = Boolean(form.titleZh.trim() && form.background.trim());

  async function downloadPack(doc: "package" | "requirement_template") {
    if (!canGeneratePack) {
      setError(t("pc_file_pack_need_basic"));
      return;
    }
    setPackBusy(doc);
    setError("");
    try {
      const wasNew = projectId == null;
      const pid = projectId ?? await onSaveDraft();
      if (!pid) return;
      if (wasNew) setFiles([]);
      await downloadFile(
        `/api/procurement/projects/${pid}/file-pack?doc=${doc}`,
        doc === "package" ? `采购文件包_${pid}.zip` : "采购需求说明书（模板）.docx",
      );
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setPackBusy(null);
    }
  }

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-secondary-800">
              {t("pc_purchase_list_section")}
              <FieldHintTooltip label={t("pc_purchase_list_section")} content={t("pc_attachments_hint")} />
            </h3>
            <p className="mt-1 text-xs text-secondary-500">{t("pc_purchase_list_first")}</p>
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border border-secondary-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-secondary-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-700"
              >
                <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                {t("pc_attach_checklist_title")}
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={6}
              className="w-80 max-w-[calc(100vw_-_2rem)] p-4"
            >
              <h4 className="text-sm font-bold text-secondary-900">{t("pc_attach_checklist_title")}</h4>
              <p className="mt-1 text-xs leading-relaxed text-secondary-500">{t("pc_attach_checklist_intro")}</p>
              <ol className="mt-3 grid gap-2.5">
                {PROCUREMENT_ATTACHMENT_CHECKLIST.map((item, index) => (
                  <li key={item.id} className="flex gap-2 text-xs leading-relaxed text-secondary-700">
                    <span className="w-4 shrink-0 text-right font-semibold tabular-nums text-secondary-400">
                      {index + 1}.
                    </span>
                    <p>
                      <span className="mr-1 font-semibold text-secondary-800">{t(item.titleKey)}</span>
                      {t(item.detailKey)}
                    </p>
                  </li>
                ))}
              </ol>
              <div className="mt-4 flex justify-end border-t border-secondary-100 pt-3">
                <a
                  href={`/api/procurement/attachment-checklist?locale=${encodeURIComponent(locale)}`}
                  download
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("pc_attach_checklist_download")}
                </a>
              </div>
            </PopoverContent>
          </Popover>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={attachKind} onChange={(e) => setAttachKind(e.target.value)} className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm sm:w-64">
            {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{t(`pc_attach_${k}`)}</option>)}
          </Select>
        </div>
        <FileDropzone
          accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.zip,.ppt,.pptx"
          maxSizeBytes={20 * 1024 * 1024}
          multiple
          files={files}
          onFilesChange={setFiles}
          onReject={(r) => setError(r === "size" ? t("pc_fz_err_size") : t("pc_fz_err_type"))}
        />
        {userAttachments.length > 0 && (
          <div className="rounded-lg border border-secondary-200">
            <div className="border-b border-secondary-100 px-3 py-2 text-[11px] font-bold text-secondary-500">
              {t("pc_attach_existing")}
            </div>
            <div className="max-h-36 divide-y divide-secondary-100 overflow-y-auto">
              {userAttachments.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-secondary-600">
                  <span className="truncate">{a.filename}</span>
                  <span className="rounded bg-teal-50 px-1.5 py-0.5 text-2xs font-semibold text-teal-700">
                    {t(`pc_attach_${a.kind}`)}
                  </span>
                  {a.lotNo && (
                    <span className="rounded bg-secondary-100 px-1.5 py-0.5 text-2xs font-semibold text-secondary-500">
                      {a.lotNo}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        {!purchaseListReady && (
          <p className="text-xs text-amber-700">{t("pc_purchase_list_required")}</p>
        )}
        {!procurementFileReady && (
          <p className="text-xs text-amber-700">{t("pc_procurement_file_required")}</p>
        )}
        <div className="rounded-lg border border-secondary-200 bg-secondary-50/40 p-3">
          <h4 className="text-xs font-bold text-secondary-700">{t("pc_file_pack_title")}</h4>
          <p className="mt-1 text-xs leading-relaxed text-secondary-500">{t("pc_file_pack_hint")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canGeneratePack || packBusy !== null}
              onClick={() => void downloadPack("package")}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {packBusy === "package" ? t("pc_file_pack_generating") : t("pc_file_pack_download")}
            </button>
            <button
              type="button"
              disabled={!canGeneratePack || packBusy !== null}
              onClick={() => void downloadPack("requirement_template")}
              className="inline-flex items-center gap-1 rounded-lg border border-secondary-300 bg-white px-3 py-1.5 text-xs font-semibold text-secondary-700 hover:border-teal-300 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {packBusy === "requirement_template" ? t("pc_file_pack_generating") : t("pc_requirement_template_download")}
            </button>
          </div>
          {!canGeneratePack && (
            <p className="mt-2 text-xs text-secondary-400">{t("pc_file_pack_need_basic")}</p>
          )}
          {projectId != null && files.length > 0 && (
            <p className="mt-2 text-xs text-secondary-400">{t("pc_file_pack_saved_note")}</p>
          )}
        </div>
        <label className="flex items-start gap-2 rounded-lg border border-secondary-200 bg-secondary-50/50 p-3 text-xs text-secondary-700">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={listConsistencyConfirmed}
            disabled={!purchaseListReady}
            onChange={(e) => setListConsistencyConfirmed(e.target.checked)}
          />
          <span>{t("pc_purchase_list_confirm")}</span>
        </label>
      </section>
    </div>
  );
}

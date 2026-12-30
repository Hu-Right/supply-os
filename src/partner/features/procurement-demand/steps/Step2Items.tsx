"use client";

/**
 * 采购文件与采购明细
 *
 * @module features/procurement-demand/steps/Step2Items
 * @description 采购清单附件优先；结构化报价明细不再要求用户填写。
 */
import { useState } from "react";
import { Download } from "lucide-react";
import { api, downloadFile } from "@/partner/core/http";
import { FieldHintTooltip, Select } from "@/partner/shared/ui";
import { isGeneratedProcurementKind, isRequirementAttachmentKind } from "@/partner/shared/constants/procurement-attachments";
import { FileDropzone } from "../FileDropzone";
import { ATTACHMENT_KINDS } from "../wizard-model";
import type { WizardScope } from "../use-wizard-scope";

export function Step2Items({ scope }: { scope: WizardScope }) {
  const {
    attachments, projectId, setAttachments,
    setError, t, listConsistencyConfirmed, setListConsistencyConfirmed,
    form, onSaveDraft,
  } = scope;
  const [packBusy, setPackBusy] = useState<string | null>(null);
  const [attachKind, setAttachKind] = useState("purchase_list");
  const [uploading, setUploading] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const userAttachments = attachments.filter((a) => !isGeneratedProcurementKind(a.kind));
  const purchaseListReady = userAttachments.some((a) => a.kind === "purchase_list");
  const procurementFileReady = userAttachments.some((a) => isRequirementAttachmentKind(a.kind));
  const canGeneratePack = Boolean(form.titleZh.trim() && form.background.trim());

  async function handleFilesChange(nextFiles: File[]) {
    if (nextFiles.length === 0 || uploading) return;
    setUploading(true);
    try {
      // 选择后立即保存并上传；上传成功后出现在“已上传附件”列表，不再显示独立的待上传行。
      await onSaveDraft(nextFiles.map((file) => ({ file, kind: attachKind })));
    } finally {
      setUploading(false);
    }
  }

  async function removeAttachment(id: number) {
    if (!projectId || removingId !== null) return;
    setRemovingId(id);
    setError("");
    try {
      await api<{ id: number; removed: boolean }>(`/api/partner/procurement/projects/${projectId}/attachments/${id}`, {
        method: "DELETE",
      });
      setAttachments((prev) => prev.filter((a) => a.id !== id));
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setRemovingId(null);
    }
  }

  async function downloadPack(doc: "package" | "requirement_template") {
    if (!canGeneratePack) {
      setError(t("pc_file_pack_need_basic"));
      return;
    }
    setPackBusy(doc);
    setError("");
    try {
      // 先把当前表单和已选附件保存到草稿，再下载文件包：文件包永远以已保存的版本为准。
      const pid = await onSaveDraft();
      if (!pid) return;
      await downloadFile(
        `/api/partner/procurement/projects/${pid}/file-pack?doc=${doc}`,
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
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canGeneratePack || packBusy !== null}
            onClick={() => void downloadPack("requirement_template")}
            className="inline-flex items-center gap-1 rounded-lg border border-secondary-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-secondary-700 hover:border-teal-300 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {packBusy === "requirement_template" ? t("pc_file_pack_generating") : t("pc_requirement_template_download")}
          </button>
          {!canGeneratePack && (
            <span className="text-xs text-secondary-400">{t("pc_file_pack_need_basic")}</span>
          )}
        </div>
        <div className={uploading ? "pointer-events-none grid gap-3 opacity-60" : "grid gap-3"}>
          <div className="grid gap-1">
            <span className="text-xs font-semibold text-secondary-600">{t("pc_attach_kind_label")}</span>
            <Select
              value={attachKind}
              onChange={(e) => setAttachKind(e.target.value)}
              className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm sm:w-64"
            >
              {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{t(`pc_attach_${k}`)}</option>)}
            </Select>
          </div>
          <FileDropzone
            accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.zip,.ppt,.pptx"
            maxSizeBytes={20 * 1024 * 1024}
            multiple
            files={[]}
            onFilesChange={(nextFiles) => void handleFilesChange(nextFiles)}
            onReject={(r) => setError(r === "size" ? t("pc_fz_err_size") : t("pc_fz_err_type"))}
          />
        </div>
        {uploading && <p className="text-xs text-secondary-500">{t("pc_attach_uploading")}</p>}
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
                  {a.versionNo === 0 && (
                    <button
                      type="button"
                      disabled={removingId === a.id}
                      onClick={() => void removeAttachment(a.id)}
                      className="ml-auto rounded px-2 py-1 text-xs text-red-500 hover:bg-red-50 disabled:opacity-50"
                    >
                      {t("pc_fz_remove")}
                    </button>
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
          </div>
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

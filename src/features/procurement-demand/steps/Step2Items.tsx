"use client";

/**
 * 采购明细 + 附件
 *
 * @module features/procurement-demand/steps/Step2Items
 * @description 明细用表格行呈现，不再一条明细一个边框卡片；附件放在明细之后。
 */
import { FieldHintTooltip, Select } from "@/shared/ui";
import { FileDropzone } from "../FileDropzone";
import { ATTACHMENT_KINDS, EMPTY_ITEM } from "../wizard-model";
import type { WizardScope } from "../use-wizard-scope";

export function Step2Items({ scope }: { scope: WizardScope }) {
  const {
    items, setItems, lotMeta, files, setFiles, attachKind, setAttachKind,
    attachLotNo, setAttachLotNo, attachments, importMsg, importing,
    onImportExcel, setError, t,
  } = scope;

  const lotNos = [...new Set(items.map((it) => it.lotNo.trim()).filter(Boolean))];
  const namedItems = items.filter((it) => it.nameZh.trim());

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-secondary-800">{t("pc_items")} <span className="text-rose-500">*</span></h3>
            <p className="mt-0.5 text-xs text-secondary-400">{t("pc_items_section_hint")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <a
              href="/downloads/templates/procurement-items-import-template.xlsx"
              download
              className="font-semibold text-teal-700 hover:underline"
            >
              {t("pc_import_template_xlsx")}
            </a>
            <label className="cursor-pointer rounded-lg border border-secondary-300 px-3 py-1.5 font-semibold text-secondary-600 hover:bg-secondary-50">
              {importing ? "…" : t("pc_import_excel")}
              <input
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => { void onImportExcel(e.target.files?.[0] ?? null); e.target.value = ""; }}
              />
            </label>
          </div>
        </div>

        {importMsg && (
          <div className="border-l-2 border-teal-500 bg-teal-50/60 px-3 py-2 text-xs text-teal-800">
            {importMsg}
          </div>
        )}

        {importMsg && lotNos.length > 0 && (
          <div className="rounded-lg border border-secondary-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-secondary-100 px-3 py-2">
              <span className="text-xs font-bold text-secondary-700">{t("pc_lot_preview_title")}</span>
              <span className="text-[11px] text-secondary-500">
                {t("pc_lot_preview_summary", { lots: lotNos.length, items: namedItems.length })}
              </span>
            </div>
            <div className="max-h-48 divide-y divide-secondary-100 overflow-y-auto">
              {lotNos.map((no) => {
                const count = items.filter((it) => it.lotNo.trim() === no && it.nameZh.trim()).length;
                return (
                  <div key={no} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-secondary-600">
                    <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{no}</span>
                    <span className="font-semibold text-secondary-700">{lotMeta[no]?.title || no}</span>
                    <span className="text-secondary-400">{t("pc_lot_preview_items", { count })}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border border-secondary-200">
          <div className="min-w-0 sm:min-w-[820px]">
            <div className="hidden bg-secondary-50 px-3 py-2 text-[11px] font-semibold text-secondary-500 sm:grid sm:grid-cols-[32px_minmax(0,1.15fr)_minmax(0,1.35fr)_64px_64px_84px_76px_32px] sm:gap-2">
              <span>#</span>
              <span>{t("pc_item_name")}</span>
              <span>{t("pc_item_spec")}</span>
              <span>{t("pc_item_qty")}</span>
              <span>{t("pc_item_unit")}</span>
              <span>{t("pc_item_lot")}</span>
              <span>{t("pc_item_alt")}</span>
              <span />
            </div>
            <div className="divide-y divide-secondary-100">
              {items.map((it, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 px-3 py-2.5 sm:grid-cols-[32px_minmax(0,1.15fr)_minmax(0,1.35fr)_64px_64px_84px_76px_32px] sm:items-center sm:gap-2"
                >
                  <span className="hidden text-[11px] font-semibold text-secondary-400 sm:block">{idx + 1}</span>
                  <input
                    value={it.nameZh}
                    onChange={(e) => setItems((p) => p.map((row, i) => (i === idx ? { ...row, nameZh: e.target.value } : row)))}
                    placeholder={t("pc_item_name")}
                    className="w-full rounded border border-transparent px-2 py-1.5 text-sm hover:border-secondary-200 focus:border-teal-500 focus:outline-none"
                  />
                  <input
                    value={it.spec}
                    onChange={(e) => setItems((p) => p.map((row, i) => (i === idx ? { ...row, spec: e.target.value } : row)))}
                    placeholder={t("pc_item_spec")}
                    className="w-full rounded border border-transparent px-2 py-1.5 text-sm hover:border-secondary-200 focus:border-teal-500 focus:outline-none"
                  />
                  <input
                    value={it.quantity}
                    onChange={(e) => setItems((p) => p.map((row, i) => (i === idx ? { ...row, quantity: e.target.value } : row)))}
                    placeholder={t("pc_item_qty")}
                    inputMode="decimal"
                    className="w-full rounded border border-transparent px-2 py-1.5 text-sm hover:border-secondary-200 focus:border-teal-500 focus:outline-none"
                  />
                  <input
                    value={it.qtyUnit}
                    onChange={(e) => setItems((p) => p.map((row, i) => (i === idx ? { ...row, qtyUnit: e.target.value } : row)))}
                    placeholder={t("pc_item_unit")}
                    className="w-full rounded border border-transparent px-2 py-1.5 text-sm hover:border-secondary-200 focus:border-teal-500 focus:outline-none"
                  />
                  <input
                    value={it.lotNo}
                    onChange={(e) => setItems((p) => p.map((row, i) => (i === idx ? { ...row, lotNo: e.target.value } : row)))}
                    placeholder={t("pc_item_lot")}
                    className="w-full rounded border border-transparent px-2 py-1.5 text-sm hover:border-secondary-200 focus:border-teal-500 focus:outline-none"
                  />
                  <label className="flex items-center gap-1.5 text-xs text-secondary-600">
                    <input
                      type="checkbox"
                      checked={it.alternativesAllowed}
                      onChange={(e) => setItems((p) => p.map((row, i) => (i === idx ? { ...row, alternativesAllowed: e.target.checked } : row)))}
                    />
                    {t("pc_item_alt")}
                  </label>
                  <button
                    type="button"
                    onClick={() => setItems((p) => (p.length > 1 ? p.filter((_, i) => i !== idx) : p))}
                    className="justify-self-end rounded px-2 py-1 text-xs text-secondary-400 hover:bg-rose-50 hover:text-rose-600"
                    aria-label={t("pc_remove_item")}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setItems((p) => [...p, { ...EMPTY_ITEM, lotNo: "" }])}
          className="justify-self-start rounded-lg border border-dashed border-secondary-300 px-3 py-2 text-xs font-semibold text-secondary-500 hover:bg-secondary-50"
        >
          + {t("pc_item_add")}
        </button>
        <p className="text-[11px] text-secondary-400">{t("pc_items_lot_hint")}</p>
      </section>

      <section className="grid gap-3 border-t border-secondary-100 pt-5">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-secondary-800">
            {t("pc_attachments")}
            <FieldHintTooltip label={t("pc_attachments")} content={t("pc_attachments_hint")} />
          </h3>
          <p className="mt-0.5 text-xs text-secondary-400">{t("pc_attachments_section_hint")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={attachKind} onChange={(e) => setAttachKind(e.target.value)} className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm sm:w-64">
            {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{t(`pc_attach_${k}`)}</option>)}
          </Select>
          <Select
            value={attachLotNo}
            onChange={(e) => setAttachLotNo(e.target.value)}
            className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm sm:w-64"
            aria-label={t("pc_attach_lot")}
          >
            <option value="">{t("pc_attach_lot_none")}</option>
            {lotNos.map((no) => <option key={no} value={no}>{no}</option>)}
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
          <div className="rounded-lg border border-secondary-200">
            <div className="border-b border-secondary-100 px-3 py-2 text-[11px] font-bold text-secondary-500">
              {t("pc_attach_existing")}
            </div>
            <div className="max-h-36 divide-y divide-secondary-100 overflow-y-auto">
              {attachments.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-secondary-600">
                  <span className="truncate">{a.filename}</span>
                  <span className="rounded bg-secondary-100 px-1.5 py-0.5 text-2xs font-semibold text-secondary-500">
                    {a.lotNo || t("pc_attach_lot_none")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

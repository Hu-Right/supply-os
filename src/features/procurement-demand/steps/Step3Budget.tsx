"use client";

/**
 * 数量与预算 / 采购结构（三层模型）
 *
 * @module features/procurement-demand/steps/Step3Budget
 * @description 事件默认 → 标包 → 明细。
 *              项目级条件在向导前序步骤维护；这里把标包作为明细的分组，
 *              每个标包内嵌自己的明细，未分配标包的明细单独一栏。
 */
import { useState } from "react";
import { FieldHintTooltip, Select } from "@/shared/ui";
import { CertRequirementsEditor } from "../CertRequirementsEditor";
import { certRequirementsText } from "../lot-cert-text";
import { PROCUREMENT_CURRENCIES } from "@/shared/constants/procurement-currencies";
import { AWARD_METHOD } from "@/shared/constants/procurement";
import {
  EMPTY_ITEM,
  EMPTY_LOT_META,
  type ItemRow,
  type LotMeta,
} from "../wizard-model";
import type { WizardScope } from "../use-wizard-scope";

export function Step3Budget({ scope }: { scope: WizardScope }) {
  const { form, items, setItems, lotMeta, setLotMeta, t, field, inputCls, labelCls } = scope;

  const lotNos = [...new Set(items.map((it) => it.lotNo.trim()).filter(Boolean))];
  const unassigned = items
    .map((it, idx) => ({ it, idx }))
    .filter(({ it }) => !it.lotNo.trim());

  const [selectedItems, setSelectedItems] = useState<number[]>([]);
  const [bulkLotNo, setBulkLotNo] = useState("");
  const selectableIndexes = items
    .map((it, idx) => (it.nameZh.trim() ? idx : -1))
    .filter((idx) => idx >= 0);
  const allSelected = selectableIndexes.length > 0 && selectableIndexes.every((idx) => selectedItems.includes(idx));

  const patchItem = (idx: number, patch: Partial<ItemRow>) =>
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setSelectedItems([]);
  };
  const addItem = (lotNo: string) => setItems((prev) => [...prev, { ...EMPTY_ITEM, lotNo }]);
  const toggleItem = (idx: number) =>
    setSelectedItems((prev) => (prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]));
  const toggleAll = () => setSelectedItems(allSelected ? [] : selectableIndexes);
  const assignBulkLot = () => {
    const lotNo = bulkLotNo.trim();
    if (!lotNo || selectedItems.length === 0) return;
    setItems((prev) => prev.map((it, idx) => (
      selectedItems.includes(idx) && it.nameZh.trim() ? { ...it, lotNo } : it
    )));
    setSelectedItems([]);
    setBulkLotNo("");
  };

  const updateLot = (no: string, patch: Partial<LotMeta>) =>
    setLotMeta((prev) => ({ ...prev, [no]: { ...EMPTY_LOT_META, ...prev[no], ...patch } }));

  const awardOptions = [
    { value: "", key: "pc_lot_award_follow" },
    { value: AWARD_METHOD.LOWEST_PRICE, key: "pc_lot_award_lowest_price" },
    { value: AWARD_METHOD.LOWEST_EVALUATED, key: "pc_lot_award_lowest_evaluated" },
    { value: AWARD_METHOD.COMPREHENSIVE, key: "pc_lot_award_comprehensive" },
    { value: AWARD_METHOD.ELIGIBILITY_FILTER, key: "pc_lot_award_eligibility_filter" },
  ];

  const renderItems = (rows: Array<{ it: ItemRow; idx: number }>, assignedTo: string | null) => (
    <div className="grid gap-2">
      {rows.map(({ it, idx }) => (
        <div
          key={idx}
          className="grid gap-2 rounded-lg border border-secondary-200 bg-white p-2 sm:grid-cols-[auto_1.2fr_1.6fr_0.55fr_0.55fr_1fr_auto]"
        >
          <input
            type="checkbox"
            checked={selectedItems.includes(idx)}
            disabled={!it.nameZh.trim()}
            onChange={() => toggleItem(idx)}
            className="self-center"
          />
          <input
            value={it.nameZh}
            onChange={(e) => patchItem(idx, { nameZh: e.target.value })}
            placeholder={t("pc_item_name")}
            className="rounded-lg border border-secondary-300 px-2 py-1.5 text-sm"
          />
          <input
            value={it.spec}
            onChange={(e) => patchItem(idx, { spec: e.target.value })}
            placeholder={t("pc_item_spec")}
            className="rounded-lg border border-secondary-300 px-2 py-1.5 text-sm"
          />
          <input
            value={it.quantity}
            onChange={(e) => patchItem(idx, { quantity: e.target.value })}
            placeholder={t("pc_item_qty")}
            className="rounded-lg border border-secondary-300 px-2 py-1.5 text-sm"
          />
          <input
            value={it.qtyUnit}
            onChange={(e) => patchItem(idx, { qtyUnit: e.target.value })}
            placeholder={t("pc_item_unit")}
            className="rounded-lg border border-secondary-300 px-2 py-1.5 text-sm"
          />
          {assignedTo ? (
            <button
              type="button"
              onClick={() => patchItem(idx, { lotNo: "" })}
              className="rounded-lg border border-secondary-300 px-2 py-1 text-xs font-semibold text-secondary-500 hover:bg-secondary-50"
            >
              {t("pc_remove_from_lot")}
            </button>
          ) : (
            <input
              value={it.lotNo}
              onChange={(e) => patchItem(idx, { lotNo: e.target.value })}
              placeholder={t("pc_item_lot")}
              className="rounded-lg border border-secondary-300 px-2 py-1.5 text-sm"
            />
          )}
          <button
            type="button"
            onClick={() => removeItem(idx)}
            className="rounded-lg px-2 py-1 text-xs font-bold text-rose-500 hover:bg-rose-50"
            aria-label={t("pc_remove_item")}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );

  const renderLotFields = (no: string) => {
    const meta = lotMeta[no] ?? EMPTY_LOT_META;
    return (
      <div className="grid gap-3 border-t border-secondary-100 bg-secondary-50/30 p-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            value={meta.title}
            onChange={(e) => updateLot(no, { title: e.target.value })}
            placeholder={t("pc_lot_title_ph")}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
          />
          <input
            value={meta.scopeNote}
            onChange={(e) => updateLot(no, { scopeNote: e.target.value })}
            placeholder={t("pc_lot_scope_ph")}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-secondary-600">
            {t("pc_lot_qualification")}
            <span className="ml-1 rounded bg-teal-50 px-1 py-0.5 text-2xs font-semibold text-teal-700">{t("pc_lot_inherit_add")}</span>
          </div>
          <button
            type="button"
            onClick={() => updateLot(no, {
              qualificationRequirementsJson: form.certRequirements,
              qualificationRequirements: certRequirementsText(form.certRequirements),
            })}
            className="rounded-lg border border-secondary-300 px-2 py-1 text-2xs font-semibold text-secondary-600 hover:bg-secondary-50"
          >
            {t("pc_lot_copy_baseline")}
          </button>
        </div>
        <CertRequirementsEditor
          value={meta.qualificationRequirementsJson}
          onChange={(next) => updateLot(no, {
            qualificationRequirementsJson: next,
            qualificationRequirements: certRequirementsText(next),
          })}
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-semibold text-secondary-600">
            {t("pc_lot_technical")}
            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_lot_only")}</span>
            <textarea
              value={meta.technicalRequirements}
              onChange={(e) => updateLot(no, { technicalRequirements: e.target.value })}
              rows={2}
              placeholder={t("pc_lot_technical_ph")}
              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-xs font-semibold text-secondary-600">
            {t("pc_lot_acceptance")}
            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_lot_only")}</span>
            <textarea
              value={meta.acceptanceMethod}
              onChange={(e) => updateLot(no, { acceptanceMethod: e.target.value })}
              rows={2}
              placeholder={t("pc_lot_acceptance_ph")}
              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
            />
          </label>
        </div>
        <label className="text-xs font-semibold text-secondary-600">
          {t("pc_lot_warranty")}
          <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_lot_only")}</span>
          <input
            value={meta.warrantyTerms}
            onChange={(e) => updateLot(no, { warrantyTerms: e.target.value })}
            placeholder={t("pc_lot_warranty_ph")}
            className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
          />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-semibold text-secondary-600">
            {t("pc_lot_delivery_days")}
            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_override")}</span>
            <input
              type="number"
              min={0}
              value={meta.deliveryDays}
              onChange={(e) => updateLot(no, { deliveryDays: e.target.value })}
              placeholder={t("pc_lot_delivery_days_ph")}
              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-xs font-semibold text-secondary-600">
            {t("pc_lot_delivery_note")}
            <input
              value={meta.deliveryNote}
              onChange={(e) => updateLot(no, { deliveryNote: e.target.value })}
              placeholder={t("pc_lot_delivery_note_ph")}
              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
            />
          </label>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-semibold text-secondary-600">
            {t("pc_lot_award_method")}
            <span className="ml-1 rounded bg-secondary-100 px-1 py-0.5 text-2xs font-semibold text-secondary-500">{t("pc_lot_inherit_override")}</span>
            <select
              value={meta.awardMethod}
              onChange={(e) => updateLot(no, { awardMethod: e.target.value })}
              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
            >
              {awardOptions.map((o) => <option key={o.value} value={o.value}>{t(o.key)}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-secondary-600">
            {t("pc_lot_award_note")}
            <input
              value={meta.awardNote}
              onChange={(e) => updateLot(no, { awardNote: e.target.value })}
              placeholder={t("pc_lot_award_note_ph")}
              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
            />
          </label>
        </div>
      </div>
    );
  };

  return (
    <div className="grid gap-4">
      <div className="rounded-xl border border-secondary-200 bg-secondary-50/40 p-3">
        <div className="text-sm font-bold text-secondary-700">{t("pc_event_defaults")}</div>
        <p className="mt-1 text-[11px] leading-relaxed text-secondary-500">{t("pc_event_defaults_hint")}</p>
        <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-secondary-600">
          <span className="rounded-full bg-white px-2 py-1">{t("pc_method")}: {form.method}</span>
          <span className="rounded-full bg-white px-2 py-1">{t("pc_quoteDeadline")}: {form.quoteDeadlineDate || "—"}</span>
          <span className="rounded-full bg-white px-2 py-1">{t("pc_paymentTerms")}: {form.paymentTerms || "—"}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-secondary-200 bg-secondary-50/40 p-2 text-xs">
        <label className="flex items-center gap-1.5 font-semibold text-secondary-600">
          <input type="checkbox" checked={allSelected} onChange={toggleAll} />
          {t("pc_bulk_select_all")}
        </label>
        <span className="text-secondary-500">{t("pc_bulk_selected", { count: selectedItems.length })}</span>
        <input
          value={bulkLotNo}
          onChange={(e) => setBulkLotNo(e.target.value)}
          placeholder={t("pc_bulk_lot_ph")}
          className="w-32 rounded-lg border border-secondary-300 px-2 py-1 text-xs"
        />
        <button
          type="button"
          onClick={assignBulkLot}
          disabled={!bulkLotNo.trim() || selectedItems.length === 0}
          className="rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t("pc_bulk_assign")}
        </button>
      </div>

      <div className="text-sm font-bold text-secondary-700">{t("pc_structure")}</div>

      {lotNos.map((no) => {
        const rows = items.map((it, idx) => ({ it, idx })).filter(({ it }) => it.lotNo.trim() === no);
        const meta = lotMeta[no] ?? EMPTY_LOT_META;
        return (
          <details key={no} className="rounded-xl border border-secondary-200 bg-white">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5">
              <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{no}</span>
              <span className={`text-sm font-bold ${meta.title ? "text-secondary-800" : "text-rose-600"}`}>
                {meta.title || t("pc_lot_preview_unnamed")}
              </span>
              <span className="text-[11px] text-secondary-400">{t("pc_lot_preview_items", { count: rows.length })}</span>
            </summary>
            {renderLotFields(no)}
            <div className="border-t border-secondary-100 p-3">
              <div className="mb-2 text-xs font-bold text-secondary-600">{t("pc_lot_items")}</div>
              {renderItems(rows, no)}
              <button
                type="button"
                onClick={() => addItem(no)}
                className="mt-2 rounded-lg border border-dashed border-secondary-300 px-3 py-1.5 text-xs font-semibold text-secondary-500 hover:bg-secondary-50"
              >
                + {t("pc_add_item")}
              </button>
            </div>
          </details>
        );
      })}

      <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="text-xs font-bold text-amber-800">{t("pc_unassigned_items")}</div>
          <span className="text-[11px] text-amber-700">{t("pc_unassigned_hint")}</span>
        </div>
        {renderItems(unassigned, null)}
        <button
          type="button"
          onClick={() => addItem("")}
          className="mt-2 rounded-lg border border-dashed border-secondary-300 px-3 py-1.5 text-xs font-semibold text-secondary-500 hover:bg-secondary-50"
        >
          + {t("pc_add_item")}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className={labelCls}>
          <span className="flex items-center gap-1.5">
            {t("pc_budget")}
            <FieldHintTooltip label={t("pc_budget")} content={t("pc_budget_hint")} />
          </span>
          <input
            value={form.budgetAmount}
            onChange={(e) => field("budgetAmount", e.target.value)}
            inputMode="decimal"
            placeholder="1000000"
            className={inputCls}
          />
        </label>
        <label className={labelCls}>
          {t("pc_currency")}
          <Select value={form.budgetCurrency} onChange={(e) => field("budgetCurrency", e.target.value)} className={inputCls}>
            {[...new Set<string>([...PROCUREMENT_CURRENCIES, form.budgetCurrency].filter(Boolean))].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </Select>
        </label>
        <label className={labelCls}>
          <span className="flex items-center gap-1.5">
            {t("pc_funding_source")}
            <FieldHintTooltip label={t("pc_funding_source")} content={t("pc_funding_source_hint")} />
          </span>
          <Select value={form.fundingSource} onChange={(e) => field("fundingSource", e.target.value)} className={inputCls}>
            <option value="">--</option>
            {["government", "intl_aid", "self_funded", "other"].map((v) => (
              <option key={v} value={v}>{t(`pc_funding_${v}`)}</option>
            ))}
          </Select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-secondary-700">
        <input type="checkbox" checked={form.budgetPublic} onChange={(e) => field("budgetPublic", e.target.checked)} />
        {t("pc_budgetPublic")}
      </label>
    </div>
  );
}

"use client";

/**
 * 标包与预算
 *
 * @module features/procurement-demand/steps/Step3Budget
 * @description 明细和数量已在「采购明细」表中维护；本步只做标包分组、
 *              标包级要求覆盖和项目预算，不再重复编辑明细。
 */
import { FieldHintTooltip, Select } from "@/shared/ui";
import { CertRequirementsEditor } from "../CertRequirementsEditor";
import { certRequirementsText } from "../lot-cert-text";
import { PROCUREMENT_CURRENCIES } from "@/shared/constants/procurement-currencies";
import { AWARD_METHOD } from "@/shared/constants/procurement";
import { EMPTY_LOT_META, type LotMeta } from "../wizard-model";
import type { WizardScope } from "../use-wizard-scope";

export function Step3Budget({ scope }: { scope: WizardScope }) {
  const { form, items, lotMeta, setLotMeta, t, field, inputCls, labelCls } = scope;

  const lotNos = [...new Set(items.map((it) => it.lotNo.trim()).filter(Boolean))];
  const namedItems = items.filter((it) => it.nameZh.trim());
  const unassignedCount = namedItems.filter((it) => !it.lotNo.trim()).length;

  const updateLot = (no: string, patch: Partial<LotMeta>) =>
    setLotMeta((prev) => ({ ...prev, [no]: { ...EMPTY_LOT_META, ...prev[no], ...patch } }));

  const awardOptions = [
    { value: "", key: "pc_lot_award_follow" },
    { value: AWARD_METHOD.LOWEST_PRICE, key: "pc_lot_award_lowest_price" },
    { value: AWARD_METHOD.LOWEST_EVALUATED, key: "pc_lot_award_lowest_evaluated" },
    { value: AWARD_METHOD.COMPREHENSIVE, key: "pc_lot_award_comprehensive" },
    { value: AWARD_METHOD.ELIGIBILITY_FILTER, key: "pc_lot_award_eligibility_filter" },
  ];

  const renderLotFields = (no: string) => {
    const meta = lotMeta[no] ?? EMPTY_LOT_META;
    return (
      <div className="grid gap-3 border-t border-secondary-100 p-3">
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
    <div className="grid gap-6">
      <section className="grid gap-3">
        <div>
          <h3 className="text-sm font-bold text-secondary-800">{t("pc_lot_settings")}</h3>
          <p className="mt-0.5 text-[11px] text-teal-700">{t("pc_lot_inherit_hint")}</p>
        </div>

        {unassignedCount > 0 && (
          <p className="border-l-2 border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {t("pc_lot_unassigned_hint", { count: unassignedCount })}
          </p>
        )}

        {lotNos.length === 0 ? (
          <p className="rounded-lg border border-dashed border-secondary-300 px-3 py-6 text-center text-xs text-secondary-400">
            {t("pc_lot_empty_hint")}
          </p>
        ) : (
          <div className="grid gap-2">
            {lotNos.map((no) => {
              const rows = namedItems.filter((it) => it.lotNo.trim() === no);
              const qty = rows.reduce((sum, it) => {
                const n = Number(String(it.quantity).replace(/[,，\s]/g, ""));
                return sum + (Number.isFinite(n) ? n : 0);
              }, 0);
              return (
                <details key={no} className="rounded-lg border border-secondary-200">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5">
                    <span className="rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{no}</span>
                    <span className="text-sm font-semibold text-secondary-800">
                      {lotMeta[no]?.title || t("pc_lot_preview_unnamed")}
                    </span>
                    <span className="text-[11px] text-secondary-400">
                      {t("pc_lot_preview_items", { count: rows.length })} · {t("pc_lot_preview_qty", { qty: qty.toLocaleString("en-US") })}
                    </span>
                  </summary>
                  {renderLotFields(no)}
                </details>
              );
            })}
          </div>
        )}
      </section>

      <section className="grid gap-3 border-t border-secondary-100 pt-5">
        <h3 className="text-sm font-bold text-secondary-800">{t("pc_budget")}</h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
            <span className="flex items-center gap-1.5">
              {t("pc_maxPrice")}
              <FieldHintTooltip label={t("pc_maxPrice")} content={t("pc_maxPrice_hint")} />
            </span>
            <input
              value={form.maxPriceAmount}
              onChange={(e) => field("maxPriceAmount", e.target.value)}
              inputMode="decimal"
              placeholder={t("pc_maxPrice_ph")}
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
      </section>
    </div>
  );
}

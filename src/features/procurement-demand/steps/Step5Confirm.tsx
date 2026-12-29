"use client";

/**
 * 检查并发布
 *
 * @module features/procurement-demand/steps/Step5Confirm
 * @description 单据式复核页：标包汇总用行列表，供应商/合规用分区表单，
 *              不再用一层套一层的卡片。
 */
import { FieldHintTooltip, Select } from "@/shared/ui";
import { COMPLIANCE_OPTIONS, CONTACT_DISCLOSURE } from "../wizard-model";
import { resolveLotAward, resolveLotDelivery, resolveLotQualification } from "../lot-inheritance";
import type { WizardScope } from "../use-wizard-scope";

export function Step5Confirm({ scope }: { scope: WizardScope }) {
  const { form, field, toggle, t, items, lotMeta, inputCls, labelCls } = scope;

  const filledItems = items.filter((it) => it.nameZh.trim());
  const lotNos = [...new Set(filledItems.map((it) => it.lotNo.trim()).filter(Boolean))];
  const unassignedCount = lotNos.length > 0 ? filledItems.filter((it) => !it.lotNo.trim()).length : 0;
  const lotRows = lotNos.map((no) => {
    const rows = filledItems.filter((it) => it.lotNo.trim() === no);
    const qty = rows.reduce((sum, it) => {
      const n = Number(String(it.quantity).replace(/[,，\s]/g, ""));
      return sum + (Number.isFinite(n) ? n : 0);
    }, 0);
    return {
      no,
      title: lotMeta[no]?.title?.trim() || "",
      scopeNote: lotMeta[no]?.scopeNote?.trim() || "",
      qualification: resolveLotQualification(lotMeta[no], form),
      delivery: resolveLotDelivery(lotMeta[no], form),
      award: resolveLotAward(lotMeta[no], form),
      count: rows.length,
      qty,
    };
  });
  const missingQty = filledItems.filter((it) => {
    const raw = String(it.quantity).trim();
    return !raw || !Number.isFinite(Number(raw.replace(/[,，\s]/g, "")));
  }).length;
  const missingSpec = filledItems.filter((it) => !it.spec.trim()).length;

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-secondary-800">{t("pc_lot_preview_title")}</h3>
            <p className="mt-0.5 text-xs text-secondary-400">{t("pc_lot_preview_hint")}</p>
            <p className="text-[11px] text-secondary-400">{t("pc_lot_effective_hint")}</p>
          </div>
          <span className="text-xs font-semibold text-secondary-500">
            {t("pc_lot_preview_summary", { lots: lotNos.length, items: filledItems.length })}
          </span>
        </div>

        {unassignedCount > 0 && (
          <p className="border-l-2 border-rose-400 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
            {t("pc_lot_preview_unassigned", { count: unassignedCount })}
          </p>
        )}

        <div className="overflow-hidden rounded-lg border border-secondary-200">
          <div className="hidden bg-secondary-50 px-3 py-2 text-[11px] font-semibold text-secondary-500 sm:grid sm:grid-cols-[70px_minmax(0,1fr)_90px_100px] sm:gap-3">
            <span>{t("pc_lot_no")}</span>
            <span>{t("pc_lot_title")}</span>
            <span>{t("pc_lot_preview_items_label")}</span>
            <span>{t("pc_lot_preview_qty_label")}</span>
          </div>
          <div className="divide-y divide-secondary-100">
            {lotRows.map((lot) => (
              <div key={lot.no} className="px-3 py-3">
                <div className="grid gap-1 sm:grid-cols-[70px_minmax(0,1fr)_90px_100px] sm:items-center sm:gap-3">
                  <span className="w-fit rounded bg-teal-600 px-1.5 py-0.5 text-2xs font-black text-white">{lot.no}</span>
                  <span className={`text-sm font-bold ${lot.title ? "text-secondary-800" : "text-rose-600"}`}>
                    {lot.title || t("pc_lot_preview_unnamed")}
                  </span>
                  <span className="text-xs text-secondary-500">{t("pc_lot_preview_items", { count: lot.count })}</span>
                  <span className="text-xs text-secondary-500">{t("pc_lot_preview_qty", { qty: lot.qty.toLocaleString("en-US") })}</span>
                </div>
                {!lot.scopeNote && (
                  <p className="mt-1 text-2xs font-semibold text-amber-600">{t("pc_lot_preview_no_scope")}</p>
                )}
                <div className="mt-1 grid gap-x-4 gap-y-0.5 text-2xs text-secondary-500 sm:grid-cols-2">
                  {lot.qualification.text && (
                    <p>{t("pc_lot_qualification")}: {lot.qualification.text}</p>
                  )}
                  {lot.delivery.text && (
                    <p>{t("pc_lot_delivery_days")}: {lot.delivery.text}</p>
                  )}
                  <p>
                    {t("pc_lot_award_method")}: {t(`pc_lot_award_${lot.award.method}`)}
                    {lot.award.source === "project" && `（${t("pc_lot_inherit_follow_project")}）`}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {(missingQty > 0 || missingSpec > 0) && (
          <p className="text-xs font-semibold text-amber-700">
            {missingQty > 0 && t("pc_lot_preview_missing_qty", { count: missingQty })}
            {missingQty > 0 && missingSpec > 0 && " · "}
            {missingSpec > 0 && t("pc_lot_preview_missing_spec", { count: missingSpec })}
          </p>
        )}
        {unassignedCount === 0 && lotRows.every((l) => l.title && l.scopeNote) && missingQty === 0 && missingSpec === 0 && (
          <p className="border-l-2 border-teal-500 bg-teal-50/60 px-3 py-2 text-xs font-semibold text-teal-700">
            {t("pc_lot_preview_ok")}
          </p>
        )}
      </section>

      <section className="grid gap-3 border-t border-secondary-100 pt-5">
        <div>
          <h3 className="text-sm font-bold text-secondary-800">{t("pc_supplierReqs")}</h3>
        </div>

        <label className={labelCls}>
          <span className="flex items-center gap-1.5">
            {t("pc_supplierQuals")} <span className="text-rose-500">*</span>
            <FieldHintTooltip label={t("pc_supplierQuals")} content={t("pc_supplierQuals_hint")} />
          </span>
          <textarea
            value={form.supplierQuals}
            onChange={(e) => field("supplierQuals", e.target.value)}
            rows={3}
            className={inputCls}
          />
        </label>

        <div className="grid gap-3">
          <div className="text-xs font-bold text-secondary-600">{t("pc_award_rules")}</div>
          <label className="flex items-center gap-2 text-sm text-secondary-700">
            <input
              type="checkbox"
              checked={form.allowPartialBid}
              onChange={(e) => field("allowPartialBid", e.target.checked)}
            />
            {t("pc_allow_partial_bid")}
          </label>
          <p className="text-[11px] text-secondary-400">{t("pc_allow_partial_bid_hint")}</p>
          <label className={labelCls}>
            {t("pc_max_award_lots")}
            <input
              type="number"
              min={1}
              value={form.maxAwardLots}
              disabled={!form.allowPartialBid}
              onChange={(e) => field("maxAwardLots", e.target.value)}
              placeholder={t("pc_max_award_lots_ph")}
              className={`${inputCls} disabled:cursor-not-allowed disabled:bg-secondary-100`}
            />
          </label>
          <p className="text-[11px] text-secondary-400">{t("pc_max_award_lots_hint")}</p>
        </div>

        <details className="rounded-lg border border-secondary-200 bg-secondary-50/30">
          <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-secondary-600">
            {t("pc_advanced_supplier")}
          </summary>
          <div className="grid gap-4 border-t border-secondary-100 p-3 sm:grid-cols-2">
          <label className={labelCls}>
            {t("pc_supplierType")}
            <Select value={form.supplierType} onChange={(e) => field("supplierType", e.target.value)} className={inputCls}>
              {["any", "manufacturer_or_agent", "manufacturer_only"].map((v) => (
                <option key={v} value={v}>{t(`pc_supplier_type_${v}`)}</option>
              ))}
            </Select>
          </label>
          <label className={labelCls}>
            <span className="flex items-center gap-1.5">
              {t("pc_contracting_mode")}
              <FieldHintTooltip label={t("pc_contracting_mode")} content={t("pc_contracting_mode_hint")} />
            </span>
            <Select value={form.contractingMode} onChange={(e) => field("contractingMode", e.target.value)} className={inputCls}>
              <option value="">--</option>
              {["direct", "consolidated", "undecided"].map((v) => (
                <option key={v} value={v}>{t(`pc_contract_${v}`)}</option>
              ))}
            </Select>
          </label>
          <label className={labelCls}>
            {t("pc_supplierConfirmDate")}
            <input type="date" value={form.supplierConfirmDate} onChange={(e) => field("supplierConfirmDate", e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("pc_contractDate")}
            <input type="date" value={form.contractDate} onChange={(e) => field("contractDate", e.target.value)} className={inputCls} />
          </label>
        </div>

        <div>
          <div className="text-xs font-bold text-secondary-600">{t("pc_cert_baseline_title")}</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {form.certRequirements.length > 0 ? form.certRequirements.map((r) => (
              <span key={`${r.code}-${r.name}`} className="rounded-full border border-secondary-200 px-2 py-1 text-2xs font-semibold text-secondary-600">
                {r.name}{r.mandatory ? ` · ${t("pc_cert_mandatory")}` : ""}
              </span>
            )) : <span className="text-xs text-secondary-400">{t("pc_cert_empty")}</span>}
          </div>
        </div>

        <label className={labelCls}>
          {t("pc_contactDisclosure")}
          <Select
            value={form.contactDisclosure}
            onChange={(e) => {
              const next = e.target.value;
              field("contactDisclosure", next);
              field("budgetPublic", next === "budget_all");
            }}
            className={inputCls}
          >
            {CONTACT_DISCLOSURE.map((v) => <option key={v} value={v}>{t(`pc_disc_${v}`)}</option>)}
          </Select>
        </label>

        <div className={labelCls}>
          <span className="flex items-center gap-1.5">
            {t("pc_compliance")}
            <FieldHintTooltip label={t("pc_compliance")} content={t("pc_compliance_hint")} />
          </span>
          <div className="mt-1 flex flex-wrap gap-2">
            {COMPLIANCE_OPTIONS.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => field("complianceFlags", toggle(form.complianceFlags, o))}
                title={t(`pc_comp_${o}_hint`)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  form.complianceFlags.includes(o)
                    ? "border-amber-500 bg-amber-50 text-amber-700"
                    : "border-secondary-300 text-secondary-600"
                }`}
              >
                {t(`pc_comp_${o}`)}
              </button>
            ))}
          </div>
          <label className="mt-2 block text-xs font-semibold text-secondary-600">
            {t("pc_complianceNote")}
            {form.complianceFlags.includes("other") ? " *" : ""}
            <input
              value={form.complianceNote}
              onChange={(e) => field("complianceNote", e.target.value)}
              placeholder={t("pc_complianceNote_ph")}
              className="mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
            />
          </label>
          </div>

        </details>

        <label className="flex items-center gap-2 text-sm text-secondary-700">
          <input type="checkbox" checked={form.authorizePublish} onChange={(e) => field("authorizePublish", e.target.checked)} />
          {t("pc_authorizePublish")} *
        </label>
      </section>

      <div className="border-l-2 border-amber-400 bg-amber-50/60 px-3 py-2.5">
        <div className="text-xs font-bold text-amber-800">{t("pc_auth_hint_title")}</div>
        <p className="mt-1 text-xs leading-relaxed text-amber-700">{t("pc_auth_hint_body")}</p>
        <p className="mt-1 text-[11px] text-amber-600">{t("pc_auth_hint_warning")}</p>
      </div>
    </div>
  );
}

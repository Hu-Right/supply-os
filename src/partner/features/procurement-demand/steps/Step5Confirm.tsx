"use client";

/**
 * 检查并发布
 *
 * @module features/procurement-demand/steps/Step5Confirm
 * @description 单据式复核页：只复核供应商类型、合规、披露和发布授权；
 *              明细、标包及商务要求由采购文件附件承载。
 */
import { FieldHintTooltip, Select } from "@/partner/shared/ui";
import { COMPLIANCE_OPTIONS, CONTACT_DISCLOSURE } from "../wizard-model";
import type { WizardScope } from "../use-wizard-scope";

export function Step5Confirm({ scope }: { scope: WizardScope }) {
  const { form, field, toggle, t, inputCls, labelCls } = scope;

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <div>
          <h3 className="text-sm font-bold text-secondary-800">{t("pc_supplierReqs")}</h3>
        </div>

        <label className={labelCls}>
          {t("pc_supplierType")}
          <Select value={form.supplierType} onChange={(e) => field("supplierType", e.target.value)} className={inputCls}>
            {["any", "manufacturer_or_agent", "manufacturer_only"].map((v) => (
              <option key={v} value={v}>{t(`pc_supplier_type_${v}`)}</option>
            ))}
          </Select>
        </label>

        <details className="rounded-lg border border-secondary-200 bg-secondary-50/30">
          <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-secondary-600">
            {t("pc_advanced_supplier")}
          </summary>
        <div className="grid gap-4 border-t border-secondary-100 p-3">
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

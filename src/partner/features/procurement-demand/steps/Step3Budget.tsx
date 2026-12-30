"use client";

/**
 * 预算
 *
 * @module features/procurement-demand/steps/Step3Budget
 * @description 采购内容和分包要求由采购文件附件承载，本步只维护项目预算信息。
 */
import { FieldHintTooltip, Select } from "@/partner/shared/ui";
import { PROCUREMENT_CURRENCIES } from "@/partner/shared/constants/procurement-currencies";
import type { WizardScope } from "../use-wizard-scope";

export function Step3Budget({ scope }: { scope: WizardScope }) {
  const { form, t, field, inputCls, labelCls } = scope;

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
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

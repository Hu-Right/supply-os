"use client";

/**
 * 交付与报价时间
 *
 * @module features/procurement-demand/steps/Step4Delivery
 * @description 只保留平台检索、截止提醒和响应控制需要的结构化字段；
 *              交付、商务、质保等详细要求在采购文件附件中说明。
 */
import { SearchableSelect } from "@/partner/shared/ui";
import type { WizardScope } from "../use-wizard-scope";

export function Step4Delivery({ scope }: { scope: WizardScope }) {
  const {
    form, field, t, countrySelectOptions,
    qaDeadlineDate, setQaDeadlineDate, inputCls, labelCls,
  } = scope;

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <h3 className="text-sm font-bold text-secondary-800">{t("pc_delivery_section")}</h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className={labelCls}>
            <span className="flex items-center gap-1">
              {t("pc_deliveryCountry")} <span className="text-rose-500">*</span>
            </span>
            <SearchableSelect
              options={countrySelectOptions}
              value={form.deliveryCountry || null}
              onChange={(value) => field("deliveryCountry", String(value ?? ""))}
              placeholder={t("pc_country_search")}
              className="mt-1"
            />
          </label>
          <label className={labelCls}>
            <span className="flex items-center gap-1">
              {form.method === "eoi" ? t("pc_deadline_eoi") : t("pc_quoteDeadline")} <span className="text-rose-500">*</span>
            </span>
            <input type="date" value={form.quoteDeadlineDate} onChange={(e) => field("quoteDeadlineDate", e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("pc_rule_qa_deadline")}
            <input type="date" value={qaDeadlineDate} onChange={(e) => setQaDeadlineDate(e.target.value)} className={inputCls} />
          </label>
        </div>
      </section>
    </div>
  );
}

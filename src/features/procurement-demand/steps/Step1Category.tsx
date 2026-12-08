"use client";

/**
 * 采购标的与资格
 *
 * @module features/procurement-demand/steps/Step1Category
 * @description 先确定品类，再补使用环境和项目级资质基线；不再把资质编辑器放在品类前面。
 */
import { FieldHintTooltip, Select } from "@/shared/ui";
import { treeOptionLabel } from "@/shared/utils/tree-option-label";
import { CertRequirementsEditor } from "../CertRequirementsEditor";
import type { WizardScope } from "../use-wizard-scope";

export function Step1Category({ scope }: { scope: WizardScope }) {
  const {
    form, field, t, locale, l1Options, l2Options, l3Options,
  } = scope;

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-secondary-800">
            {t("pc_category")} <span className="text-rose-500">*</span>
            <FieldHintTooltip label={t("pc_category")} content={t("pc_category_hint")} />
          </h3>
          <p className="mt-0.5 text-xs text-secondary-400">{t("pc_category_section_hint")}</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Select
            value={form.categoryL1}
            onChange={(e) => { field("categoryL1", e.target.value); field("categoryL2", ""); field("categoryL3", ""); }}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
          >
            <option value="">{t("pc_category_l1")}</option>
            {l1Options.map((o) => <option key={o.key} value={o.key}>{treeOptionLabel(o, locale)}</option>)}
          </Select>
          <Select
            value={form.categoryL2}
            onChange={(e) => { field("categoryL2", e.target.value); field("categoryL3", ""); }}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
            disabled={!form.categoryL1}
          >
            <option value="">{t("pc_category_l2")}</option>
            {l2Options.map((o) => <option key={o.key} value={o.key}>{treeOptionLabel(o, locale)}</option>)}
          </Select>
          <Select
            value={form.categoryL3}
            onChange={(e) => field("categoryL3", e.target.value)}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm"
            disabled={!form.categoryL2}
          >
            <option value="">{t("pc_category_l3")}</option>
            {l3Options.map((o) => <option key={o.key} value={o.key}>{treeOptionLabel(o, locale)}</option>)}
          </Select>
        </div>
      </section>

      <section className="grid gap-2 border-t border-secondary-100 pt-5">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-secondary-800">
          {t("pc_usageEnv")}
          <FieldHintTooltip label={t("pc_usageEnv")} content={t("pc_usageEnv_hint")} />
        </h3>
        <textarea
          value={form.usageEnv}
          onChange={(e) => field("usageEnv", e.target.value)}
          rows={2}
          placeholder={t("pc_usageEnv_ph")}
          className="w-full rounded-lg border border-secondary-300 bg-white px-3 py-2 text-sm"
        />
      </section>

      <section className="grid gap-3 border-t border-secondary-100 pt-5">
        <div>
          <h3 className="text-sm font-bold text-secondary-800">{t("pc_cert_baseline_title")}</h3>
          <p className="mt-0.5 text-xs text-secondary-400">{t("pc_cert_baseline_hint")}</p>
        </div>
        <CertRequirementsEditor
          value={form.certRequirements}
          onChange={(next) => field("certRequirements", next)}
        />
      </section>
    </div>
  );
}

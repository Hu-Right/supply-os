"use client";

/**
 * 采购标的与资格
 *
 * @module features/procurement-demand/steps/Step1Category
 * @description 只维护用于检索和匹配的采购品类；供应商资格及证书要求随采购文件附件提交。
 */
import { FieldHintTooltip, Select } from "@/partner/shared/ui";
import { treeOptionLabel } from "@/partner/shared/utils/tree-option-label";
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
        <p className="text-xs text-secondary-500">{t("pc_category_level_hint")}</p>
      </section>

    </div>
  );
}

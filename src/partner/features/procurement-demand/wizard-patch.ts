/**
 * RFQ 发布向导的落库映射（纯函数，可单测）
 *
 * @module features/procurement-demand/wizard-patch
 * @description 从 ProcurementWizard 拆出：表单状态 → 项目主表 PATCH 载荷。
 *              只提交发布表单仍可编辑的字段；详细交付、商务、资格要求由附件承载。
 */
import { parseBudgetAmount } from "@/partner/shared/constants/procurement-currencies";
import { countryName } from "@/partner/shared/constants/countries";
import type { FormState } from "./wizard-model";

/** 表单 → 项目主表 PATCH 载荷（camelCase 契约，null 表示清空） */
export function buildProjectPatch(form: FormState, locale: string): Record<string, unknown> {
  return {
    titleZh: form.titleZh.trim(),
    background: form.background.trim() || null,
    otherNotes: form.otherNotes.trim() || null,
    purpose: form.purpose,
    internalProjectNo: form.internalProjectNo.trim() || null,
    objectTypes: form.objectTypes.join(",") || "goods",
    method: form.method,
    primaryUgtCode: form.categoryL3 || form.categoryL2 || form.categoryL1 || null,
    usageEnv: form.usageEnv.trim() || null,
    budgetAmount: parseBudgetAmount(form.budgetAmount),
    budgetCurrency: form.budgetCurrency,
    maxPriceAmount: parseBudgetAmount(form.maxPriceAmount),
    budgetPublic: form.budgetPublic ? 1 : 0,
    deliveryCountry: form.deliveryCountry ? countryName(form.deliveryCountry, locale) : null,
    deliveryCountryCode: form.deliveryCountry || null,
    fundingSource: form.fundingSource || null,
    supplierType: form.supplierType,
    quoteDeadlineAt: form.quoteDeadlineDate
      ? Math.floor(new Date(`${form.quoteDeadlineDate}T23:59:59+08:00`).getTime() / 1000)
      : null,
    compliance: JSON.stringify({ flags: form.complianceFlags, note: form.complianceNote.trim() || null }),
    authorizePublish: form.authorizePublish ? 1 : 0,
    contactDisclosure: form.contactDisclosure,
  };
}

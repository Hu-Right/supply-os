/**
 * RFQ 发布向导的落库映射（纯函数，可单测）
 *
 * @module features/procurement-demand/wizard-patch
 * @description 从 ProcurementWizard 拆出：表单状态 → 项目主表 PATCH 载荷。
 *              只做字段映射与归一，不发请求。
 */
import { guaranteeTypes } from "@/shared/constants/guarantees";
import { parseBudgetAmount } from "@/shared/constants/procurement-currencies";
import { countryName } from "@/shared/constants/countries";
import type { FormState } from "./wizard-model";

/** 表单 → 项目主表 PATCH 载荷（camelCase 契约，null 表示清空） */
export function buildProjectPatch(form: FormState, locale: string): Record<string, unknown> {
  return {
    titleZh: form.titleZh.trim(),
    titleEn: form.titleEn.trim() || null,
    background: form.background.trim() || null,
    otherNotes: form.otherNotes.trim() || null,
    purpose: form.purpose,
    internalProjectNo: form.internalProjectNo.trim() || null,
    objectTypes: form.objectTypes.join(",") || "goods",
    method: form.method,
    primaryUgtCode: form.categoryL3 || form.categoryL2 || form.categoryL1 || null,
    usageEnv: form.usageEnv.trim() || null,
    certRequirements: form.certRequirements,
    budgetAmount: parseBudgetAmount(form.budgetAmount),
    budgetCurrency: form.budgetCurrency,
    maxPriceAmount: parseBudgetAmount(form.maxPriceAmount),
    budgetPublic: form.budgetPublic ? 1 : 0,
    deliveryCountry: form.deliveryCountry ? countryName(form.deliveryCountry, locale) : null,
    deliveryCountryCode: form.deliveryCountry || null,
    deliveryCity: form.deliveryCity.trim() || null,
    deliveryAddress: form.deliveryAddress.trim() || null,
    deadlineDate: form.deadlineDate || null,
    installNeeds: form.installNeeds.join(",") || null,
    logisticsNote: form.logisticsNote.trim() || null,
    incoterm: form.incoterm || null,
    incotermPlace: form.incoterm ? form.incotermPlace.trim() || null : null,
    incotermVersion: form.incoterm ? form.incotermVersion || "2020" : null,
    paymentTerms: form.paymentTerms.trim() || null,
    guarantees: guaranteeTypes(form.guarantees) || null,
    guaranteeConfig: form.guarantees,
    batchDelivery: form.batchDelivery ? 1 : 0,
    batchNote: form.batchNote.trim() || null,
    fundingSource: form.fundingSource || null,
    contractingMode: form.contractingMode || null,
    qtyTolerance: form.qtyTolerance.trim() || null,
    supplierQuals: form.supplierQuals.trim() || null,
    supplierType: form.supplierType,
    quoteDeadlineAt: form.quoteDeadlineDate
      ? Math.floor(new Date(`${form.quoteDeadlineDate}T23:59:59+08:00`).getTime() / 1000)
      : null,
    supplierConfirmDate: form.supplierConfirmDate || null,
    contractDate: form.contractDate || null,
    compliance: JSON.stringify({ flags: form.complianceFlags, note: form.complianceNote.trim() || null }),
    authorizePublish: form.authorizePublish ? 1 : 0,
    contactDisclosure: form.contactDisclosure,
    allowPartialBid: form.allowPartialBid ? 1 : 0,
    maxAwardLots: form.allowPartialBid && form.maxAwardLots.trim() && Number.isFinite(Number(form.maxAwardLots))
      ? Math.max(1, Math.floor(Number(form.maxAwardLots)))
      : null,
  };
}

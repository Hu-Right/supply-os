/**
 * RFQ 发布向导的步骤校验（纯函数，可单测）
 *
 * @module features/procurement-demand/wizard-validation
 * @description 从 ProcurementWizard 拆出：每步进入下一步/提交前的必填校验。
 *              返回错误文案 key（调用方翻译），空串表示通过。
 */
import { parseBudgetAmount } from "@/shared/constants/procurement-currencies";
import {
  PROCUREMENT_BACKGROUND_MAX_LENGTH,
  PROCUREMENT_USAGE_ENV_MAX_LENGTH,
} from "@/shared/constants/procurement-text-limits";
import type { FormState, ItemRow, LotMeta } from "./wizard-model";

export interface WizardValidationState {
  form: FormState;
  items: ItemRow[];
  /** 品目三级节点的推导码；空表示未选类目 */
  derivedUgt: string;
  /** 提问/答疑截止日期（YYYY-MM-DD）；可选 */
  qaDeadlineDate?: string;
  /** 标包元信息：key = lotNo；用于提交前标包完整性校验 */
  lotMeta?: Record<string, LotMeta>;
}

/** 步骤索引的语义：0 基本信息 / 1 类目 / 2 品目与资质 / 3 预算 / 4 交付 / 5 确认 */
export function validateWizardStep(
  index: number,
  state: WizardValidationState,
  t: (key: string) => string,
): string {
  const { form, derivedUgt } = state;
  if (index === 0 && !form.titleZh.trim()) return t("pc_err_title");
  if (index === 0 && !form.background.trim()) return t("pc_err_background");
  if (index === 0 && form.background.length > PROCUREMENT_BACKGROUND_MAX_LENGTH) {
    return t("pc_err_background_max");
  }
  if (index === 0 && form.usageEnv.length > PROCUREMENT_USAGE_ENV_MAX_LENGTH) {
    return t("pc_err_usage_env_max");
  }
  // 品类必填，最低 L1、最高 L3；采购明细不是发布必填。
  if (index === 1 && !derivedUgt) return t("pc_err_category");
  if (index === 3 && form.budgetAmount.trim() && parseBudgetAmount(form.budgetAmount) === null) {
    return t("pc_err_budget");
  }
  if (index === 3 && form.maxPriceAmount.trim() && parseBudgetAmount(form.maxPriceAmount) === null) {
    return t("pc_err_max_price");
  }
  if (index === 3 && form.budgetAmount.trim() && form.maxPriceAmount.trim()) {
    const budget = parseBudgetAmount(form.budgetAmount);
    const maxPrice = parseBudgetAmount(form.maxPriceAmount);
    if (budget != null && maxPrice != null && maxPrice > budget) {
      return t("pc_err_max_price_over_budget");
    }
  }
  if (index === 4) {
    if (!form.deliveryCountry.trim()) return t("pc_err_delivery");
    if (!form.quoteDeadlineDate) return t("pc_err_deadline");
    if (state.qaDeadlineDate && form.quoteDeadlineDate && state.qaDeadlineDate > form.quoteDeadlineDate) {
      return t("pc_err_qa_deadline");
    }
  }
  if (index === 5 && !form.authorizePublish) return t("pc_err_authorize");
  if (index === 5 && form.complianceFlags.includes("other") && !form.complianceNote.trim()) {
    return t("pc_err_compliance_note");
  }
  return "";
}

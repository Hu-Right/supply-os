/**
 * 项目级 / 标包级继承规则
 *
 * @module features/procurement-demand/lot-inheritance
 * @description 发布页的项目级字段是「所有包默认」，标包级字段是「本包追加/覆盖」。
 *              这里把规则收敛成纯函数，页面与预览共用同一口径，避免项目级和标包级
 *              各填一套、供应商不知道以哪个为准。
 *
 *              规则：
 *              - 资质/认证：项目级是全局基线，标包级是追加项（additive）；
 *              - 交付：标包填了交付天数/说明就覆盖，否则跟随项目最晚交付日期/分批政策；
 *              - 评标：标包选了评标方式就覆盖，否则跟随项目采购方式推导的评标法；
 *              - 技术/验收/质保：只有标包级，没有项目级默认。
 */
import { AWARD_METHOD_BY_METHOD } from "@/shared/constants/procurement";
import type { FormState, LotMeta } from "./wizard-model";
import { certRequirementsText } from "./lot-cert-text";

export type LotInheritanceMode = "additive" | "override" | "lot-only";

export const LOT_INHERITANCE_RULES = {
  qualification: "additive",
  delivery: "override",
  award: "override",
  technical: "lot-only",
  acceptance: "lot-only",
  warranty: "lot-only",
} as const satisfies Record<string, LotInheritanceMode>;

export interface EffectiveText {
  source: "project" | "lot" | "project+lot" | "none";
  text: string;
}

function projectQualificationText(form: FormState): string {
  const certs = form.certRequirements
    .map((r) => `${r.name}${r.mandatory ? "（强制）" : "（加分）"}`)
    .filter(Boolean);
  const note = form.supplierQuals.trim();
  return [...certs, note].filter(Boolean).join("；");
}

/** 资质：项目基线 + 本包追加 */
export function resolveLotQualification(lot: LotMeta | undefined, form: FormState): EffectiveText {
  const project = projectQualificationText(form);
  const own = certRequirementsText(lot?.qualificationRequirementsJson)
    || lot?.qualificationRequirements?.trim()
    || "";
  if (project && own) return { source: "project+lot", text: `${project}；本包追加：${own}` };
  if (project) return { source: "project", text: project };
  if (own) return { source: "lot", text: own };
  return { source: "none", text: "" };
}

/** 交付：本包填了天数/说明就覆盖，否则跟随项目最晚交付 */
export function resolveLotDelivery(lot: LotMeta | undefined, form: FormState): EffectiveText {
  const days = lot?.deliveryDays?.trim() || "";
  const note = lot?.deliveryNote?.trim() || "";
  if (days || note) {
    return {
      source: "lot",
      text: [days ? `${days} 天` : "", note].filter(Boolean).join("；"),
    };
  }
  if (form.deadlineDate) return { source: "project", text: `最晚交付 ${form.deadlineDate}` };
  if (form.batchNote.trim()) return { source: "project", text: form.batchNote.trim() };
  return { source: "none", text: "" };
}

/** 评标：本包选了就覆盖，否则跟随项目采购方式 */
export function resolveLotAward(lot: LotMeta | undefined, form: FormState): { source: "project" | "lot"; method: string } {
  const own = lot?.awardMethod?.trim();
  if (own) return { source: "lot", method: own };
  return { source: "project", method: AWARD_METHOD_BY_METHOD[form.method] || "lowest_price" };
}

/**
 * 向导步骤校验（纯函数）：把「点下一步/提交被静默放行」的风险钉在单测里。
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_FORM, EMPTY_ITEM } from "@/features/procurement-demand/wizard-model";
import { validateWizardStep } from "@/features/procurement-demand/wizard-validation";

const t = (key: string) => key;
const base = { form: { ...DEFAULT_FORM }, items: [{ ...EMPTY_ITEM }], derivedUgt: "UGT-05" };

/** 资质行最小形状（与 CertRequirement 对齐） */
const CERT_ROW = { code: "", name: "", custom: true, mandatory: true };

describe("validateWizardStep", () => {
  it("步骤 0：标题必填（空白不算）", () => {
    expect(validateWizardStep(0, base, t)).toBe("pc_err_title");
    expect(validateWizardStep(0, { ...base, form: { ...base.form, titleZh: "  采购  " } }, t)).toBe("");
  });

  it("步骤 1：采购品类必填，至少选到 L1", () => {
    expect(validateWizardStep(1, { ...base, derivedUgt: "" }, t)).toBe("pc_err_category");
    expect(validateWizardStep(1, { ...base, derivedUgt: "UGT-05" }, t)).toBe("");
  });

  it("步骤 2：没有品目可提交，但自填资质名不能为空", () => {
    expect(validateWizardStep(2, base, t)).toBe("");
    const withItem = { ...base, items: [{ ...EMPTY_ITEM, nameZh: "服务器" }] };
    expect(validateWizardStep(2, withItem, t)).toBe("");
    const withBadCert = {
      ...withItem,
      form: { ...base.form, certRequirements: [{ ...CERT_ROW, name: " " }] },
    };
    expect(validateWizardStep(2, withBadCert, t)).toBe("pc_err_cert_custom");
  });

  it("步骤 3：预算填了但不是合法金额 → 拦住", () => {
    const bad = { ...base, form: { ...base.form, budgetAmount: "abc" } };
    expect(validateWizardStep(3, bad, t)).toBe("pc_err_budget");
    const ok = { ...base, form: { ...base.form, budgetAmount: "1000" } };
    expect(validateWizardStep(3, ok, t)).toBe("");
    const badMax = { ...base, form: { ...base.form, maxPriceAmount: "abc" } };
    expect(validateWizardStep(3, badMax, t)).toBe("pc_err_max_price");
    const overBudget = { ...base, form: { ...base.form, budgetAmount: "1000", maxPriceAmount: "2000" } };
    expect(validateWizardStep(3, overBudget, t)).toBe("pc_err_max_price_over_budget");
  });

  it("步骤 3：多标包时不允许部分明细未分配标包", () => {
    const items = [
      { ...EMPTY_ITEM, nameZh: "锄头", lotNo: "LOT-01" },
      { ...EMPTY_ITEM, nameZh: "砍刀", lotNo: "" },
    ];
    expect(validateWizardStep(3, { ...base, items }, t)).toBe("pc_err_lot_unassigned");
    const allAssigned = items.map((it) => ({ ...it, lotNo: it.lotNo || "LOT-02" }));
    expect(validateWizardStep(3, { ...base, items: allAssigned }, t)).toBe("");
  });

  it("步骤 4：交付地点/报价截止必填", () => {
    const noDelivery = { ...base, form: { ...base.form, quoteDeadlineDate: "2026-12-31" } };
    expect(validateWizardStep(4, noDelivery, t)).toBe("pc_err_delivery");
    const noDeadline = { ...base, form: { ...base.form, deliveryCountry: "CN", deliveryCity: "上海" } };
    expect(validateWizardStep(4, noDeadline, t)).toBe("pc_err_deadline");
    const ok = {
      ...base,
      form: { ...base.form, deliveryCountry: "CN", deliveryCity: "上海", quoteDeadlineDate: "2026-12-31" },
    };
    expect(validateWizardStep(4, ok, t)).toBe("");
  });

  it("步骤 4：答疑截止不能晚于报价截止", () => {
    const ok = {
      ...base,
      qaDeadlineDate: "2026-12-30",
      form: { ...base.form, deliveryCountry: "CN", deliveryCity: "上海", quoteDeadlineDate: "2026-12-31" },
    };
    expect(validateWizardStep(4, ok, t)).toBe("");
    expect(validateWizardStep(4, { ...ok, qaDeadlineDate: "2027-01-01" }, t)).toBe("pc_err_qa_deadline");
  });

  it("步骤 5：必须勾选发布授权；合规选 other 必须填说明", () => {
    expect(validateWizardStep(5, { ...base, form: { ...base.form, authorizePublish: false } }, t)).toBe(
      "pc_err_authorize",
    );
    const noNote = { ...base, form: { ...base.form, complianceFlags: ["other"], complianceNote: "" } };
    expect(validateWizardStep(5, noNote, t)).toBe("pc_err_compliance_note");
  });
});

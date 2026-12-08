/**
 * 项目级 / 标包级继承规则单测
 * @module tests/unit/features/procurement-demand/lot-inheritance.test.ts
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_FORM, EMPTY_LOT_META } from "@/features/procurement-demand/wizard-model";
import {
  resolveLotAward,
  resolveLotDelivery,
  resolveLotQualification,
} from "@/features/procurement-demand/lot-inheritance";

const form = {
  ...DEFAULT_FORM,
  method: "rfq",
  deadlineDate: "2027-01-20",
  supplierQuals: "近三年同类业绩",
  certRequirements: [{ code: "ISO9001", name: "ISO 9001", custom: false, mandatory: true }],
};

describe("lot inheritance", () => {
  it("资质：项目基线 + 本包追加", () => {
    const r = resolveLotQualification({ ...EMPTY_LOT_META, qualificationRequirements: "CE" }, form);
    expect(r.source).toBe("project+lot");
    expect(r.text).toContain("ISO 9001（强制）");
    expect(r.text).toContain("本包追加：CE");
    expect(r.text).not.toContain("近三年同类业绩");
  });

  it("资质：只有项目基线时来源为 project", () => {
    expect(resolveLotQualification(EMPTY_LOT_META, form).source).toBe("project");
  });

  it("交付：本包填了天数就覆盖，否则跟随项目最晚交付", () => {
    expect(resolveLotDelivery({ ...EMPTY_LOT_META, deliveryDays: "45" }, form)).toMatchObject({
      source: "lot",
      text: "45 天",
    });
    expect(resolveLotDelivery(EMPTY_LOT_META, form)).toMatchObject({
      source: "project",
      text: "最晚交付 2027-01-20",
    });
  });

  it("评标：本包为空时跟随项目采购方式推导", () => {
    expect(resolveLotAward(EMPTY_LOT_META, form)).toEqual({
      source: "project",
      method: "lowest_price",
    });
    expect(resolveLotAward({ ...EMPTY_LOT_META, awardMethod: "comprehensive" }, form)).toEqual({
      source: "lot",
      method: "comprehensive",
    });
  });
});

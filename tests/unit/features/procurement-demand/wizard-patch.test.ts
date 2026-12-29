/**
 * 向导落库映射（纯函数）：表单 → 项目 PATCH 载荷。
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_FORM } from "@/features/procurement-demand/wizard-model";
import { buildProjectPatch } from "@/features/procurement-demand/wizard-patch";

describe("buildProjectPatch", () => {
  it("字符串 trim、空串转 null、默认值保持", () => {
    const patch = buildProjectPatch({ ...DEFAULT_FORM, titleZh: "  采购服务器  " }, "zh");
    expect(patch.titleZh).toBe("采购服务器");
    expect(patch.titleEn).toBeNull();
    expect(patch.objectTypes).toBe("goods");
    expect(patch.budgetAmount).toBeNull();
    expect(patch.deliveryCountry).toBeNull();
    expect(patch.deliveryCountryCode).toBeNull();
  });

  it("预算解析成数字；交付国家同时出中文名与 ISO 码", () => {
    const patch = buildProjectPatch(
      { ...DEFAULT_FORM, budgetAmount: "1,000", deliveryCountry: "CN", deliveryCity: "上海" },
      "zh",
    );
    expect(patch.budgetAmount).toBe(1000);
    expect(patch.deliveryCountryCode).toBe("CN");
    expect(patch.deliveryCountry).toBe("中国");
    expect(patch.deliveryCity).toBe("上海");
  });

  it("最高限价与预算一样解析；其他补充事宜去空白后为空则落 null", () => {
    const patch = buildProjectPatch(
      { ...DEFAULT_FORM, maxPriceAmount: "2,000", otherNotes: "  需提供样品  " },
      "zh",
    );
    expect(patch.maxPriceAmount).toBe(2000);
    expect(patch.otherNotes).toBe("需提供样品");
    expect(buildProjectPatch({ ...DEFAULT_FORM, otherNotes: "  " }, "zh").otherNotes).toBeNull();
  });

  it("Incoterm 未填时不落版本与地点", () => {
    const patch = buildProjectPatch(
      { ...DEFAULT_FORM, incoterm: "", incotermPlace: "上海港", incotermVersion: "2020" },
      "zh",
    );
    expect(patch.incoterm).toBeNull();
    expect(patch.incotermPlace).toBeNull();
    expect(patch.incotermVersion).toBeNull();
  });

  it("合规旗标序列化为 JSON；报价截止转时间戳", () => {
    const patch = buildProjectPatch(
      { ...DEFAULT_FORM, complianceFlags: ["medical"], complianceNote: "需许可", quoteDeadlineDate: "2026-12-31" },
      "zh",
    );
    expect(JSON.parse(String(patch.compliance))).toEqual({ flags: ["medical"], note: "需许可" });
    expect(typeof patch.quoteDeadlineAt).toBe("number");
  });

  it("授标规则：默认允许按包投标、最多包数留空", () => {
    const patch = buildProjectPatch(DEFAULT_FORM, "zh");
    expect(patch.allowPartialBid).toBe(1);
    expect(patch.maxAwardLots).toBeNull();
  });

  it("授标规则：填写最多包数时落数字；关闭按包投标时清空", () => {
    const withMax = buildProjectPatch({ ...DEFAULT_FORM, maxAwardLots: "3" }, "zh");
    expect(withMax.maxAwardLots).toBe(3);
    const disabled = buildProjectPatch(
      { ...DEFAULT_FORM, allowPartialBid: false, maxAwardLots: "3" },
      "zh",
    );
    expect(disabled.allowPartialBid).toBe(0);
    expect(disabled.maxAwardLots).toBeNull();
  });

  it("选中的最细品类写入主表，未继续选择时保留 L1/L2", () => {
    const l1 = buildProjectPatch({ ...DEFAULT_FORM, categoryL1: "UGT-05" }, "zh");
    expect(l1.primaryUgtCode).toBe("UGT-05");
    const l3 = buildProjectPatch({
      ...DEFAULT_FORM, categoryL1: "UGT-05", categoryL2: "UGT-0505", categoryL3: "UGT-050501",
    }, "zh");
    expect(l3.primaryUgtCode).toBe("UGT-050501");
  });
});

/**
 * treeOptionLabel 单元测试
 * 钉住三个不变量：
 * 1. zh 优先中文名，其余语言优先英文名（en/ar/ru/es/fr/pt 同一口径）；
 * 2. 主语言缺失时回退另一语言，不返回空串；
 * 3. 双语言都缺失时回退节点码（UGT 码），保证下拉项永远可读。
 */
import { describe, it, expect } from "vitest";
import { treeOptionLabel } from "@/shared/utils/tree-option-label";

const OPTION = {
  key: "UGT-010101",
  nameZh: "住宅建筑施工",
  nameEn: "Residential Building Construction",
};

describe("treeOptionLabel", () => {
  it("zh：显示中文名", () => {
    expect(treeOptionLabel(OPTION, "zh")).toBe("住宅建筑施工");
  });

  it("非 zh：显示英文名（en/ar/es/fr/pt/ru 同一口径）", () => {
    for (const locale of ["en", "ar", "es", "fr", "pt", "ru"]) {
      expect(treeOptionLabel(OPTION, locale)).toBe("Residential Building Construction");
    }
  });

  it("英文缺失：回退中文名", () => {
    expect(treeOptionLabel({ key: "UGT-01", nameZh: "建筑施工", nameEn: "" }, "en")).toBe("建筑施工");
  });

  it("中文缺失：回退英文名", () => {
    expect(treeOptionLabel({ key: "UGT-01", nameZh: "", nameEn: "Construction" }, "zh")).toBe("Construction");
  });

  it("双语缺失：回退节点码", () => {
    expect(treeOptionLabel({ key: "UGT-01" }, "en")).toBe("UGT-01");
    expect(treeOptionLabel({ key: "UGT-01", nameZh: "  ", nameEn: "" }, "zh")).toBe("UGT-01");
  });
});

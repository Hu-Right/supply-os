/**
 * 买家名噪声判定（P2）：地址碎片/代号/错误页不应进入译名与人工队列。
 */
import { describe, it, expect } from "vitest";

import { isLikelyNonOrgName } from "@/lib/services/buyer/name-quality";

describe("isLikelyNonOrgName", () => {
  it("错误页 / URL / 邮箱 / 占位词", () => {
    expect(isLikelyNonOrgName("Error 500 (Server Error)")).toBe(true);
    expect(isLikelyNonOrgName("https://example.com/x")).toBe(true);
    expect(isLikelyNonOrgName("ops@example.com")).toBe(true);
    expect(isLikelyNonOrgName("N/A")).toBe(true);
    expect(isLikelyNonOrgName(".")).toBe(true);
  });

  it("地址碎片（地址词 + 数字）", () => {
    expect(isLikelyNonOrgName("3rd Floor Tower G World Trade Centre")).toBe(true);
    expect(isLikelyNonOrgName("Sector 32, Chandigarh")).toBe(true);
    expect(isLikelyNonOrgName("Plot 12, Sector 5, New Delhi")).toBe(true);
  });

  it("办公室代号与通用词（但保留 ILO/WHO 这类国际组织缩写）", () => {
    expect(isLikelyNonOrgName("Det")).toBe(true);
    expect(isLikelyNonOrgName("Ho")).toBe(true);
    expect(isLikelyNonOrgName("Ncr")).toBe(true);
    expect(isLikelyNonOrgName("Office")).toBe(true);
    expect(isLikelyNonOrgName("Department")).toBe(true);
    expect(isLikelyNonOrgName("ILO")).toBe(false);
    expect(isLikelyNonOrgName("WHO")).toBe(false);
    expect(isLikelyNonOrgName("3M Company")).toBe(false);
  });

  it("真实机构名不误杀", () => {
    expect(isLikelyNonOrgName("NATO - North Atlantic Treaty Organization")).toBe(false);
    expect(isLikelyNonOrgName("Ministry of Health")).toBe(false);
    expect(isLikelyNonOrgName("Bapco Energies")).toBe(false);
    expect(isLikelyNonOrgName("Viešoji įstaiga CPO LT")).toBe(false);
    expect(isLikelyNonOrgName("وزارة التعليم")).toBe(false);
    expect(isLikelyNonOrgName("中华人民共和国财政部")).toBe(false);
  });

  it("非拉丁文字的真实机构名也不误杀", () => {
    expect(isLikelyNonOrgName("ΔΗΜΟΣ ΠΕΙΡΑΙΑ")).toBe(false);
    expect(isLikelyNonOrgName("ΓΕΝΙΚΟ ΝΟΣΟΚΟΜΕΙΟ ΛΑΡΙΣΑΣ")).toBe(false);
    expect(isLikelyNonOrgName("საქართველოს ჯანდაცვის სამინისტრო")).toBe(false);
    expect(isLikelyNonOrgName(" وزارة التعليم")).toBe(false);
  });
});

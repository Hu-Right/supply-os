/**
 * 标包资质结构化 ↔ 文本 单测
 * @module tests/unit/features/procurement-demand/lot-cert-text.test.ts
 */
import { describe, expect, it } from "vitest";
import { certRequirementsFromText, certRequirementsText } from "@/features/procurement-demand/lot-cert-text";

describe("lot cert text", () => {
  it("结构化要求 → 可读文本，保留强制/加分", () => {
    expect(certRequirementsText([
      { code: "ISO9001", name: "ISO 9001", custom: false, mandatory: true },
      { code: "CE", name: "CE", custom: false, mandatory: false },
    ])).toBe("ISO 9001（强制）；CE（加分）");
  });

  it("旧文本 → 自定义结构化要求，按分号/换行拆分", () => {
    expect(certRequirementsFromText("ISO 9001；CE\n同类业绩")).toEqual([
      { code: "", name: "ISO 9001", custom: true, mandatory: true },
      { code: "", name: "CE", custom: true, mandatory: true },
      { code: "", name: "同类业绩", custom: true, mandatory: true },
    ]);
  });

  it("空文本 → 空数组", () => {
    expect(certRequirementsFromText("  ")).toEqual([]);
  });
});

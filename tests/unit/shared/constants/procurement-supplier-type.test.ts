import { describe, expect, it } from "vitest";
import { supplierTypeSatisfies } from "@/shared/constants/procurement-supplier-type";

describe("supplierTypeSatisfies", () => {
  it("any 不限制，未声明也可通过", () => {
    expect(supplierTypeSatisfies("any", null)).toBe(true);
  });

  it("manufacturer_only 只接受制造商", () => {
    expect(supplierTypeSatisfies("manufacturer_only", "manufacturer")).toBe(true);
    expect(supplierTypeSatisfies("manufacturer_only", "authorized_agent")).toBe(false);
    expect(supplierTypeSatisfies("manufacturer_only", "trader")).toBe(false);
  });

  it("manufacturer_or_agent 接受制造商或授权代理", () => {
    expect(supplierTypeSatisfies("manufacturer_or_agent", "manufacturer")).toBe(true);
    expect(supplierTypeSatisfies("manufacturer_or_agent", "authorized_agent")).toBe(true);
    expect(supplierTypeSatisfies("manufacturer_or_agent", "trader")).toBe(false);
    expect(supplierTypeSatisfies("manufacturer_or_agent", null)).toBe(false);
  });
});

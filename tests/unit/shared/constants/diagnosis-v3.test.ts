import { describe, it, expect } from "vitest";
import {
  DIAGNOSIS_V3_DIMENSIONS,
  DIAGNOSIS_V3_FIELD_MAP,
  DIAGNOSIS_V3_FORM_FIELDS,
  DIAGNOSIS_V3_INDICATORS,
  DIAGNOSIS_V3_PARTS,
  assertDiagnosisV3Intact,
  scoreDiagnosisV3Field,
} from "@/shared/constants/diagnosis-v3";
import { filterTargetMarkets } from "@/shared/constants/diagnosis-dimensions";

describe("diagnosis V3 constants", () => {
  it("passes structural self-check", () => {
    expect(() => assertDiagnosisV3Intact()).not.toThrow();
    expect(DIAGNOSIS_V3_PARTS.reduce((s, p) => s + p.weight, 0)).toBe(100);
    expect(DIAGNOSIS_V3_DIMENSIONS).toHaveLength(12);
    // 2026-11-27：维度 12 拆成「业绩有无 + 能否举证 + 台账纪律」三指标，故 25/23 → 26/24
    expect(DIAGNOSIS_V3_INDICATORS).toHaveLength(26);
    expect(DIAGNOSIS_V3_FORM_FIELDS).toHaveLength(24);
  });

  it("certificates are derived, not collected", () => {
    const certCoverage = DIAGNOSIS_V3_FIELD_MAP["cert_coverage"];
    expect(certCoverage.source).toBe("derived");
    expect(certCoverage.scored).toBe(true);
    expect(DIAGNOSIS_V3_FORM_FIELDS.some((f) => f.key === "cert_coverage")).toBe(false);
    expect(DIAGNOSIS_V3_FORM_FIELDS.some((f) => f.key === "cert_ledger")).toBe(false);
    expect(DIAGNOSIS_V3_FORM_FIELDS.some((f) => f.key === "cert_delivery")).toBe(false);
  });

  it("target market is a required, non-scored prerequisite", () => {
    const target = DIAGNOSIS_V3_FIELD_MAP["target_markets"];
    expect(target.required).toBe(true);
    expect(target.scored).toBe(false);
    // 2026-12-11：中国侧剥离（ADR-0028），27 → 26
    expect(target.options).toHaveLength(26);
    expect(target.options).not.toContain("CN");
  });

  it("multi-select scores by option points, capped at 5", () => {
    const channels = DIAGNOSIS_V3_FIELD_MAP["target_channels"];
    expect(scoreDiagnosisV3Field(channels, [])).toBe(0);
    expect(scoreDiagnosisV3Field(channels, [...(channels.options ?? [])])).toBe(5);
  });

  it("历史目标市场值过滤：CN 与乱码丢掉，只留在册市场", () => {
    expect(filterTargetMarkets(["CN", "EU", "MOON"])).toEqual(["EU"]);
    expect(filterTargetMarkets("CN")).toEqual([]);
    expect(filterTargetMarkets(undefined)).toEqual([]);
  });

  it("single-choice scores follow the explicit scoreMap", () => {
    const pricing = DIAGNOSIS_V3_FIELD_MAP["cost_pricing"];
    expect(scoreDiagnosisV3Field(pricing, pricing.options![0])).toBe(0);
    expect(scoreDiagnosisV3Field(pricing, pricing.options![pricing.options!.length - 1])).toBe(5);
  });
});

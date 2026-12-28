import { describe, expect, it } from "vitest";
import { OBJECT_OPTIONS } from "@/features/procurement-demand/wizard-model";

describe("RFQ 采购对象范围", () => {
  it("向导只开放货物和标准服务，不提供工程或解决方案", () => {
    expect(OBJECT_OPTIONS).toEqual(["goods", "service"]);
  });
});

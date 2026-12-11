/**
 * aggregateBeltsByProvince / beltsOfProvince — 地图省份聚合共享口径测试
 * @module tests/unit/features/industry-belt/aggregate.test.ts
 * @description 钉住地图页与供应商页共用的三条聚合不变量（aggregate.ts）：
 *              1. **兵团并入新疆**：无独立几何的「新疆生产建设兵团」计数与国家级数并入
 *                 「新疆维吾尔自治区」，自身键被删除（着色与面板都不出现兵团）；
 *              2. **跨省集群不入图**：province 为空的行只进 crossCount，不出现在任何省份键里；
 *              3. **省层列表排序**：国家级在前、同级按名称；兵团行跟随新疆键被取到。
 */
import { describe, it, expect } from "vitest";
import { aggregateBeltsByProvince, beltsOfProvince, BELT_BINGTUAN, BELT_XINJIANG } from "@/features/industry-belt/aggregate";

const row = (province: string | null, level: "national" | "province", name = "集群") => ({ province, level, name });

describe("aggregateBeltsByProvince", () => {
  it("兵团并入新疆（总数与国家级数），自身键删除", () => {
    const { countsByProvince, nationalByProvince, ranking } = aggregateBeltsByProvince([
      row("新疆维吾尔自治区", "province"),
      row(BELT_BINGTUAN, "national"),
      row(BELT_BINGTUAN, "province"),
    ]);
    expect(countsByProvince[BELT_XINJIANG]).toBe(3);
    expect(nationalByProvince[BELT_XINJIANG]).toBe(1);
    expect(countsByProvince[BELT_BINGTUAN]).toBeUndefined();
    expect(ranking.map(([p]) => p)).toEqual([BELT_XINJIANG]);
  });

  it("跨省集群只计数提示，不出现在省份键里", () => {
    const { countsByProvince, crossCount } = aggregateBeltsByProvince([
      row("广东省", "national"),
      row(null, "national", "京津冀集群"),
      row(null, "province"),
    ]);
    expect(crossCount).toBe(2);
    expect(Object.keys(countsByProvince)).toEqual(["广东省"]);
  });

  it("排行按集群数降序", () => {
    const { ranking } = aggregateBeltsByProvince([
      row("广东省", "province"), row("广东省", "national"), row("广东省", "province"),
      row("江苏省", "national"),
    ]);
    expect(ranking).toEqual([
      ["广东省", 3],
      ["江苏省", 1],
    ]);
  });
});

describe("beltsOfProvince", () => {
  it("取到该省全部集群：国家级在前、同级按名称；兵团跟随新疆键取到", () => {
    const items = [
      row("广东省", "province", "市级集群"),
      row("广东省", "national", "深圳集群"),
      row(BELT_BINGTUAN, "province", "兵团集群"),
    ];
    const gd = beltsOfProvince(items, "广东省");
    expect(gd.map((c) => c.name)).toEqual(["深圳集群", "市级集群"]);

    const xj = beltsOfProvince(items, BELT_XINJIANG);
    expect(xj.map((c) => c.name)).toEqual(["兵团集群"]);
  });
});

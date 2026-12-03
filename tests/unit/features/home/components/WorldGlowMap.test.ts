/**
 * 世界地图点中/悬停命中判定（纯函数）
 *
 * 画布不是 DOM 元素列表，点击与悬停都靠「最近的可见数据点」反查国家。
 * 这里钉住命中半径与最近点选择：点海洋/空白不选中，避免误高亮。
 */
import { describe, it, expect } from "vitest";

import { findNearestDot, type Dot } from "@/features/home/components/WorldGlowMap";

const dot = (over: Partial<Dot>): Dot => ({
  x: 0, y: 0, name: "X", iso: "XX", count: 1, pct: 1, ...over,
});

describe("findNearestDot", () => {
  it("命中半径内返回最近的点，并带出 ISO2", () => {
    const dots = [dot({ x: 10, y: 10, iso: "AA" }), dot({ x: 40, y: 40, iso: "BB" })];
    expect(findNearestDot(dots, 12, 12)?.iso).toBe("AA");
    expect(findNearestDot(dots, 38, 41)?.iso).toBe("BB");
  });

  it("超出半径（默认 12px）返回 null：点海洋/空白不选中", () => {
    const dots = [dot({ x: 10, y: 10, iso: "AA" })];
    expect(findNearestDot(dots, 30, 30)).toBeNull();
    expect(findNearestDot(dots, 0, 0)).toBeNull();
  });

  it("自定义半径生效", () => {
    const dots = [dot({ x: 10, y: 10, iso: "AA" })];
    expect(findNearestDot(dots, 30, 30, 40)?.iso).toBe("AA");
  });

  it("空点集返回 null", () => {
    expect(findNearestDot([], 0, 0)).toBeNull();
  });
});

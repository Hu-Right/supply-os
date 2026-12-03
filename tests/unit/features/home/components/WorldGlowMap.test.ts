/**
 * 世界地图命中判定（纯函数）
 *
 * 画布不是 DOM 元素列表：点中/悬停先认光点（精确），再认国土多边形——
 * 大国的光点很稀，只按光点命中会导致「点国土没反应」。
 */
import { describe, it, expect } from "vitest";

import {
  countryAtPoint,
  findNearestDot,
  shapeKeyOf,
  type CountryShape,
  type Dot,
} from "@/features/home/components/WorldGlowMap";

const dot = (over: Partial<Dot>): Dot => ({
  x: 0, y: 0, name: "X", iso: "XX", count: 1, pct: 1, ...over,
});

const square = (
  key: string,
  iso: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): CountryShape => ({
  key,
  iso,
  en: key,
  zh: key,
  rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]],
  bbox: { x0, y0, x1, y1 },
});

describe("findNearestDot", () => {
  it("命中半径内返回最近的点，并带出 ISO2", () => {
    const dots = [dot({ x: 10, y: 10, iso: "AA" }), dot({ x: 40, y: 40, iso: "BB" })];
    expect(findNearestDot(dots, 12, 12)?.iso).toBe("AA");
    expect(findNearestDot(dots, 38, 41)?.iso).toBe("BB");
  });

  it("超出半径（默认 12px）返回 null", () => {
    const dots = [dot({ x: 10, y: 10, iso: "AA" })];
    expect(findNearestDot(dots, 30, 30)).toBeNull();
  });

  it("自定义半径生效", () => {
    const dots = [dot({ x: 10, y: 10, iso: "AA" })];
    expect(findNearestDot(dots, 30, 30, 40)?.iso).toBe("AA");
  });

  it("空点集返回 null", () => {
    expect(findNearestDot([], 0, 0)).toBeNull();
  });
});

describe("countryAtPoint（按国土命中）", () => {
  const shapes = [square("AA", "AA", 0, 0, 100, 100), square("BB", "BB", 200, 0, 260, 60)];

  it("点在国土内命中对应国家（没有光点也能点中）", () => {
    expect(countryAtPoint(shapes, 50, 50)?.key).toBe("AA");
    expect(countryAtPoint(shapes, 230, 30)?.key).toBe("BB");
  });

  it("bbox 外/国家之间的空隙不命中", () => {
    expect(countryAtPoint(shapes, 150, 50)).toBeNull();
    expect(countryAtPoint(shapes, 0, 200)).toBeNull();
  });

  it("空形状集返回 null", () => {
    expect(countryAtPoint([], 10, 10)).toBeNull();
  });
});

describe("shapeKeyOf", () => {
  it("优先 ISO2，缺省用国名兜底（GeoJSON 少数国家没有 ISO_A2）", () => {
    expect(shapeKeyOf({ iso: "DE", en: "Germany" })).toBe("DE");
    expect(shapeKeyOf({ iso: "", en: "Kosovo" })).toBe("Kosovo");
  });
});

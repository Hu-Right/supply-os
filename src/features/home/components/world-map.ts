import { getCountryDisplayName } from "@/shared/data/countryNames";
/**
 * 世界地图几何与数据层（纯逻辑，不含 React）
 *
 * @module features/home/components/world-map
 * @description 从 WorldGlowMap.tsx 拆出：GeoJSON 类型、墨卡托投影、多边形几何、
 *              点密度采样、命中判定（光点/国土）与标签锚点。
 *              组件只负责状态与交互，绘制在 world-draw.ts。
 */
export type CountryDatum = { country: string; count: number };

export interface GeoFeature {
  en: string;
  zh: string;
  iso: string;
  rings: number[][][];
  lng: number;
  lat: number;
}

export interface WorldGeo {
  features: GeoFeature[];
}

export interface Dot {
  x: number;
  y: number;
  name: string;
  /** ISO2 码：点击高亮时用于定位国家多边形 */
  iso: string;
  count: number;
  pct: number;
}

/** 点中/悬停命中的国家（气泡与高亮共用） */
export interface SelectedCountry {
  key: string;
  name: string;
  count: number;
  pct: number;
  x: number;
  y: number;
}

/** 命中半径（像素）：悬停气泡与点击选中共用同一套判定 */
export const DOT_HIT_RADIUS = 12;

/** 国家多边形（投影后的屏幕坐标）：点击/悬停按国土命中，而不是只认光点 */
export interface CountryShape {
  /** iso 为空时用国名兜底：高亮与选中态都靠它 */
  key: string;
  iso: string;
  en: string;
  zh: string;
  rings: number[][][];
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export function shapeKeyOf(f: { iso: string; en: string }): string {
  return f.iso || f.en;
}

/** 屏幕坐标 → 命中的国家（bbox 预筛 + 偶奇规则），未命中返回 null */
export function countryAtPoint(
  shapes: readonly CountryShape[],
  x: number,
  y: number,
): CountryShape | null {
  for (const s of shapes) {
    const { x0, y0, x1, y1 } = s.bbox;
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    let inside = false;
    for (const ring of s.rings) {
      if (pointInRing(x, y, ring)) inside = !inside;
    }
    if (inside) return s;
  }
  return null;
}

/** 找出离鼠标最近的可见数据点；超出命中半径返回 null（点海洋不选中） */
export function findNearestDot(
  dots: readonly Dot[],
  mx: number,
  my: number,
  maxDistance = DOT_HIT_RADIUS,
): Dot | null {
  let best: Dot | null = null;
  let bestDistance = maxDistance;
  for (const d of dots) {
    const dist = Math.hypot(d.x - mx, d.y - my);
    if (dist < bestDistance) {
      bestDistance = dist;
      best = d;
    }
  }
  return best;
}

export interface LabelAnchor {
  x: number;
  y: number;
  name: string;
  count: number;
}

export interface RawFeature {
  properties?: Record<string, unknown> | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
}

/** 1 个光点代表多少条有效商机 */
export const DOT_UNIT = 100;
/** 单国最多撒点数：避免巴西这种量级糊成一整块 */
export const MAX_DOTS_PER_COUNTRY = 2200;
export const MAX_LABELS = 5;
export const FONT_STACK = '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif';

let worldPromise: Promise<{ features?: RawFeature[] }> | null = null;

export function loadWorld(): Promise<{ features?: RawFeature[] }> {
  if (!worldPromise) {
    worldPromise = fetch("/world-map.json").then((res) => {
      if (!res.ok) throw new Error(`world map ${res.status}`);
      return res.json() as Promise<{ features?: RawFeature[] }>;
    });
    worldPromise.catch(() => {
      worldPromise = null;
    });
  }
  return worldPromise;
}

export const clampLat = (lat: number) => Math.max(-78, Math.min(78, lat));
export const mercX = (lng: number) => (lng + 180) / 360;
export const mercY = (lat: number) => {
  const r = (clampLat(lat) * Math.PI) / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + r / 2)) / Math.PI) / 2;
};

export function ringArea(ring: number[][]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function ringCentroid(ring: number[][]): [number, number] {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f;
    cx += (p[0] + q[0]) * f;
    cy += (p[1] + q[1]) * f;
  }
  a /= 2;
  if (!a) return [0, 0];
  return [cx / (6 * a), cy / (6 * a)];
}

/** 点在多边形内（射线法，奇偶规则） */
export function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** 可复现的伪随机（同一份数据每次生成的星点位置一致，避免刷新跳动） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface RingPart {
  ring: number[][];
  area: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function ringParts(f: GeoFeature): RingPart[] {
  const parts: RingPart[] = [];
  for (const ring of f.rings) {
    const area = Math.abs(ringArea(ring));
    if (area <= 0) continue;
    let minX = 180;
    let maxX = -180;
    let minY = 90;
    let maxY = -90;
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    parts.push({ ring, area, minX, maxX, minY, maxY });
  }
  return parts;
}

/** 在国家多边形内均匀撒 n 个点（按各岛面积加权选块） */
export function sampleDots(parts: RingPart[], n: number, rng: () => number): number[][] {
  if (!parts.length) return [];
  const totalArea = parts.reduce((s, p) => s + p.area, 0);
  const out: number[][] = [];
  let guard = 0;
  const limit = n * 60 + 200;
  while (out.length < n && guard < limit) {
    guard++;
    let pick = rng() * totalArea;
    let part = parts[0];
    for (const p of parts) {
      pick -= p.area;
      if (pick <= 0) {
        part = p;
        break;
      }
    }
    const lng = part.minX + rng() * (part.maxX - part.minX);
    const lat = part.minY + rng() * (part.maxY - part.minY);
    if (pointInRing(lng, lat, part.ring)) out.push([lng, lat]);
  }
  return out;
}

/** GeoJSON → 可绘制多边形 + 质心 */
export function buildWorld(raw: { features?: RawFeature[] }): WorldGeo {
  const features: GeoFeature[] = [];
  for (const f of raw.features ?? []) {
    const props = f.properties ?? {};
    const en = String(props.NAME ?? props.ADMIN ?? props.SOVEREIGNT ?? "");
    if (!en || en === "Antarctica") continue;
    const g = f.geometry;
    if (!g?.coordinates) continue;
    const polys: number[][][][] =
      g.type === "Polygon"
        ? [g.coordinates as number[][][]]
        : g.type === "MultiPolygon"
          ? (g.coordinates as number[][][][])
          : [];
    const rings: number[][][] = [];
    let best: number[][] | null = null;
    let bestArea = 0;
    for (const poly of polys) {
      for (let i = 0; i < poly.length; i++) {
        const ring: number[][] = [];
        for (const pt of poly[i]) {
          const lng = Number(pt[0]);
          const lat = Number(pt[1]);
          if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
          ring.push([Math.round(lng * 100) / 100, Math.round(lat * 100) / 100]);
        }
        if (ring.length < 4) continue;
        rings.push(ring);
        const area = Math.abs(ringArea(ring));
        if (i === 0 && area > bestArea) {
          bestArea = area;
          best = ring;
        }
      }
    }
    if (!rings.length) continue;
    const [lng, lat] = best ? ringCentroid(best) : [0, 0];
    const isoRaw = String(props.ISO_A2 ?? props.ISO_A2_EH ?? "");
    const iso = /^[A-Z]{2}$/.test(isoRaw) ? isoRaw : "";
    features.push({ en, iso, zh: getCountryDisplayName(en, "zh"), rings, lng, lat });
  }
  return { features };
}

/** 预渲染的柔光点（每个星点只 drawImage 一次，几千个也不卡） */
let inkSprite: HTMLCanvasElement | null = null;
export function getInkSprite(): HTMLCanvasElement | null {
  if (inkSprite) return inkSprite;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(15,118,110,0.9)");
  g.addColorStop(0.45, "rgba(15,118,110,0.38)");
  g.addColorStop(1, "rgba(15,118,110,0)");
  
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(32, 32, 32, 0, Math.PI * 2);
  ctx.fill();
  inkSprite = canvas;
  return canvas;
}

export const dotCountOf = (count: number): number =>
  Math.max(1, Math.min(MAX_DOTS_PER_COUNTRY, Math.round(count / DOT_UNIT)));

/** 画布绘制：底图 → 点密度星光 → Top 标注；返回所有光点供 hover 命中 */

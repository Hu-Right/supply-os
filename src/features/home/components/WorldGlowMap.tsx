"use client";

/**
 * 全球商机光点图 — 点密度 / 夜景灯光
 * World opportunity dot-density glow map
 *
 * @module features/home/components/WorldGlowMap
 * @description 每个国家按「有效商机数量」撒出成比例的光点（1 点 ≈ DOT_UNIT 条），
 *              点在国家多边形内均匀分布，密集处自然连成一片亮区——用点密度而不是
 *              行政区填色表达「哪里公告多」。参考 ECharts lines-ny（纽约路网）那种
 *              密集发光纹理，但用点而非线段，避免暗示线路/流向。
 *
 *              - 点的数量 ∝ 商机数（下限 1 点，上限 MAX_DOTS_PER_COUNTRY，防止单国糊成一块）；
 *               - 点分布只到国家级，不冒充城市坐标；国名按当前 locale；
 *               - 画布按视口懒加载，世界地图 GeoJSON 模块级缓存，只取一次。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/core/i18n";
import { getCountryDisplayName, initCountryNames } from "@/shared/data/countryNames";
import { MARKET_ANCHORS } from "../data/market-anchors";

type CountryDatum = { country: string; count: number };

interface GeoFeature {
  en: string;
  zh: string;
  iso: string;
  rings: number[][][];
  lng: number;
  lat: number;
}

interface WorldGeo {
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
interface SelectedCountry {
  key: string;
  name: string;
  count: number;
  pct: number;
  x: number;
  y: number;
}

/** 命中半径（像素）：悬停气泡与点击选中共用同一套判定 */
const DOT_HIT_RADIUS = 12;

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

interface LabelAnchor {
  x: number;
  y: number;
  name: string;
  count: number;
}

interface RawFeature {
  properties?: Record<string, unknown> | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
}

/** 1 个光点代表多少条有效商机 */
const DOT_UNIT = 100;
/** 单国最多撒点数：避免巴西这种量级糊成一整块 */
const MAX_DOTS_PER_COUNTRY = 2200;
const MAX_LABELS = 5;
const FONT_STACK = '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif';

let worldPromise: Promise<{ features?: RawFeature[] }> | null = null;

function loadWorld(): Promise<{ features?: RawFeature[] }> {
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

const clampLat = (lat: number) => Math.max(-78, Math.min(78, lat));
const mercX = (lng: number) => (lng + 180) / 360;
const mercY = (lat: number) => {
  const r = (clampLat(lat) * Math.PI) / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + r / 2)) / Math.PI) / 2;
};

function ringArea(ring: number[][]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function ringCentroid(ring: number[][]): [number, number] {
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
function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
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
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface RingPart {
  ring: number[][];
  area: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function ringParts(f: GeoFeature): RingPart[] {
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
function sampleDots(parts: RingPart[], n: number, rng: () => number): number[][] {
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
function buildWorld(raw: { features?: RawFeature[] }): WorldGeo {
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
function getInkSprite(): HTMLCanvasElement | null {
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

const dotCountOf = (count: number): number =>
  Math.max(1, Math.min(MAX_DOTS_PER_COUNTRY, Math.round(count / DOT_UNIT)));

/** 画布绘制：底图 → 点密度星光 → Top 标注；返回所有光点供 hover 命中 */
function drawChart(opts: {
  canvas: HTMLCanvasElement;
  geo: WorldGeo;
  countries: CountryDatum[];
  locale: string;
  width: number;
  height: number;
  /** 点中选中的国家（shapeKeyOf）：该多边形高亮，其余保持原样 */
  selectedKey?: string | null;
}): { dots: Dot[]; shapes: CountryShape[]; dataByKey: Map<string, { name: string; count: number }> } {
  const { canvas, geo, countries, locale, width, height, selectedKey } = opts;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { dots: [], shapes: [], dataByKey: new Map() };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // 画布保持透明：夜景区块的通栏底色与氛围光由 WorldMapSection 提供，避免出现"画布边界"

  // 投影
  let x0 = 1;
  let x1 = 0;
  let y0 = 1;
  let y1 = 0;
  for (const f of geo.features) {
    for (const ring of f.rings) {
      for (const [lng, lat] of ring) {
        const x = mercX(lng);
        const y = mercY(lat);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const padX = Math.max(22, width * 0.035);
  const padY = Math.max(18, height * 0.05);
  const scale = Math.min((width - padX * 2) / (x1 - x0), (height - padY * 2) / (y1 - y0));
  const ox = (width - (x1 - x0) * scale) / 2 - x0 * scale;
  const oy = (height - (y1 - y0) * scale) / 2 - y0 * scale;
  const px = (lng: number) => ox + mercX(lng) * scale;
  const py = (lat: number) => oy + mercY(lat) * scale;

  // 陆地（选中国高亮：更深的填充 + 描边，其余保持中性浅灰）
  // 同时把每个国家的多边形投影成屏幕坐标，供「点国土即命中」使用。
  const shapes: CountryShape[] = [];
  for (const f of geo.features) {
    const path = new Path2D();
    const projected: number[][][] = [];
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    for (const ring of f.rings) {
      const pr: number[][] = [];
      ring.forEach(([lng, lat], i) => {
        const X = px(lng);
        const Y = py(lat);
        pr.push([X, Y]);
        if (X < bx0) bx0 = X;
        if (X > bx1) bx1 = X;
        if (Y < by0) by0 = Y;
        if (Y > by1) by1 = Y;
        if (i === 0) path.moveTo(X, Y);
        else path.lineTo(X, Y);
      });
      path.closePath();
      projected.push(pr);
    }
    const key = shapeKeyOf(f);
    shapes.push({
      key, iso: f.iso, en: f.en, zh: f.zh,
      rings: projected,
      bbox: { x0: bx0, y0: by0, x1: bx1, y1: by1 },
    });
    const selected = Boolean(selectedKey) && key === selectedKey;
    ctx.fillStyle = selected ? "rgba(15,118,110,0.18)" : "#ececec";
    ctx.fill(path, "evenodd");
    ctx.strokeStyle = selected ? "rgba(15,118,110,0.85)" : "rgba(120,120,120,.30)";
    ctx.lineWidth = selected ? 1.2 : 0.5;
    ctx.stroke(path);
  }

  // 数据 → 每国撒点
  const byZh = new Map(geo.features.map((f) => [f.zh, f]));
  const byEn = new Map(geo.features.map((f) => [f.en.toLowerCase(), f]));
  const total = countries.reduce((s, c) => s + c.count, 0) || 1;
  const dots: Dot[] = [];
  /** 国家 key → 数据（点国土时即使没点中光点也能显示数量） */
  const dataByKey = new Map<string, { name: string; count: number }>();
  const labels: LabelAnchor[] = [];
  const sprite = getInkSprite();
  const dotSize = width < 640 ? 6 : 8;

  for (const c of countries) {
    if (!c.count) continue;
    const feature = byZh.get(getCountryDisplayName(c.country, "zh")) ?? byEn.get(c.country.toLowerCase());
    if (!feature) continue;
    const parts = ringParts(feature);
    const rng = mulberry32(hashString(`${feature.iso}:${c.count}`));
    const points = sampleDots(parts, dotCountOf(c.count), rng);
    const name = getCountryDisplayName(c.country, locale);
    const pct = (c.count / total) * 100;
    dataByKey.set(shapeKeyOf(feature), { name, count: c.count });
    for (const [lng, lat] of points) {
      dots.push({ x: px(lng), y: py(lat), name, iso: feature.iso, count: c.count, pct });
    }
    const anchor = MARKET_ANCHORS[feature.iso];
    labels.push({
      x: px(anchor ? anchor[0] : feature.lng),
      y: py(anchor ? anchor[1] : feature.lat),
      name,
      count: c.count,
    });
  }

  // 星光层：加色叠加，密的地方自然更亮
  if (sprite) {
    ctx.save();
    
    for (const d of dots) {
      ctx.globalAlpha = 0.20;
      ctx.drawImage(sprite, d.x - dotSize / 2, d.y - dotSize / 2, dotSize, dotSize);
    }
    ctx.restore();
    // 灯芯：小亮点，让点有颗粒感
    ctx.save();
    ctx.fillStyle = "rgba(15,118,110,.6)";
    for (const d of dots) {
      ctx.beginPath();
      ctx.arc(d.x, d.y, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Top 标注（移动端只留第一），同屏避让
  const topN = width < 640 ? 1 : Math.min(MAX_LABELS, labels.length);
  const topLabels = [...labels].sort((a, b) => b.count - a.count).slice(0, topN);
  const fontSize = width < 640 ? 10 : 12;
  ctx.font = `600 ${fontSize}px ${FONT_STACK}`;
  ctx.textBaseline = "middle";
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const p of topLabels) {
    const text = `${p.name} ${p.count.toLocaleString(locale)}`;
    const textWidth = ctx.measureText(text).width;
    let x = p.x + 12;
    if (x + textWidth > width - 12) x = p.x - textWidth - 12;
    x = Math.max(8, Math.min(x, width - textWidth - 8));
    let baseY = p.y - 14;
    if (baseY < 16) baseY = p.y + 22;
    let chosenY: number | null = null;
    for (const dy of [0, 20, -20, 40, -40, 62]) {
      const y = Math.max(14, Math.min(baseY + dy, height - 14));
      const rect = { x: x - 5, y: y - 9, w: textWidth + 10, h: 18 };
      const hit = placed.some(
        (q) => rect.x < q.x + q.w && rect.x + rect.w > q.x && rect.y < q.y + q.h && rect.y + rect.h > q.y,
      );
      if (!hit) {
        chosenY = y;
        placed.push(rect);
        break;
      }
    }
    if (chosenY === null) continue;
    ctx.fillStyle = "rgba(255,255,255,.88)";
    ctx.fillRect(x - 5, chosenY - 9, textWidth + 10, 18);
    ctx.fillStyle = "rgba(15,23,42,.9)";
    ctx.fillText(text, x, chosenY);
  }

  return { dots, shapes, dataByKey };
}

export function WorldGlowMap({ countries }: { countries: CountryDatum[] }) {
  const { t, locale } = useLocale();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const geoRef = useRef<WorldGeo | null>(null);
  const dotsRef = useRef<Dot[]>([]);
  const shapesRef = useRef<CountryShape[]>([]);
  const dataByKeyRef = useRef<Map<string, { name: string; count: number }>>(new Map());
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tip, setTip] = useState<{ x: number; y: number; name: string; count: number; pct: number } | null>(null);
  /** 点中选中的国家：高亮其多边形，并把同一份气泡固定显示 */
  const [selected, setSelected] = useState<SelectedCountry | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    (async () => {
      try {
        const [raw] = await Promise.all([loadWorld(), initCountryNames()]);
        if (cancelled) return;
        geoRef.current = buildWorld(raw);
        setReady(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const geo = geoRef.current;
    if (!ready || !canvas || !geo || !size.w || !size.h) return;
    const { dots, shapes, dataByKey } = drawChart({
      canvas, geo, countries, locale,
      width: size.w, height: size.h,
      selectedKey: selected?.key ?? null,
    });
    dotsRef.current = dots;
    shapesRef.current = shapes;
    dataByKeyRef.current = dataByKey;
  }, [ready, size, countries, locale, selected?.key]);

  const total = useMemo(() => countries.reduce((s, c) => s + c.count, 0), [countries]);

  /** 命中：先认光点（精确），否则认国土多边形（大国/无光点国家也能点中） */
  const resolveHit = useCallback((x: number, y: number): SelectedCountry | null => {
    const dot = findNearestDot(dotsRef.current, x, y);
    if (dot) {
      return {
        key: dot.iso || dot.name,
        name: dot.name,
        count: dot.count,
        pct: dot.pct,
        x: dot.x,
        y: dot.y,
      };
    }
    const shape = countryAtPoint(shapesRef.current, x, y);
    if (!shape) return null;
    const data = dataByKeyRef.current.get(shape.key);
    const count = data?.count ?? 0;
    return {
      key: shape.key,
      name: data?.name ?? getCountryDisplayName(shape.en, locale),
      count,
      pct: total > 0 ? (count / total) * 100 : 0,
      x,
      y,
    };
  }, [locale, total]);

  const onMove = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const hit = resolveHit(event.clientX - rect.left, event.clientY - rect.top);
    // 悬停到别的国家临时显示它的；移到空白处回到已选中那个——点中后数量一直显示
    setTip(hit ?? selected);
  }, [resolveHit, selected]);

  /** 点中：高亮该国 + 固定同一份气泡；点空白清除选中 */
  const onClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const hit = resolveHit(event.clientX - rect.left, event.clientY - rect.top);
    setSelected(hit);
    setTip(hit);
  }, [resolveHit]);

  const onLeave = useCallback(() => {
    setTip(selected);
  }, [selected]);

  return (
    <div
      ref={wrapRef}
      className="relative h-[420px] w-full cursor-pointer sm:h-[520px] lg:h-[600px]"
      data-testid="world-glow-map"
      role="img"
      aria-label={t("homeWorldMapAria", { countries: countries.length, total })}
      onMouseMove={onMove}
      onClick={onClick}
      onMouseLeave={onLeave}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {!ready && !failed && (
        <div className="absolute inset-0 grid place-items-center text-xs text-slate-500">
          {t("chartUiLoadingMap")}
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 grid place-items-center text-xs text-rose-500">
          {t("chartUiMapLoadError")}
        </div>
      )}

      {tip && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[120%] rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-xs text-slate-700 shadow-xl"
          style={{ left: tip.x, top: tip.y }}
        >
          <div className="text-slate-600">{tip.name}</div>
          <div className="font-semibold text-teal-700">
            {t("chartUiMapTooltipCount", { n: tip.count.toLocaleString() })} · {tip.pct.toFixed(1)}%
          </div>
        </div>
      )}

      {ready && (
        <>
          <div className="pointer-events-none absolute bottom-4 left-4 rounded-xl border border-slate-200 bg-white/85 px-3 py-2 text-[10px] leading-relaxed text-slate-500 backdrop-blur-sm">
            <div className="flex justify-between gap-8">
              <span>{t("chartUiMapLegendLow")}</span>
              <span>{t("chartUiMapLegendHigh")}</span>
            </div>
            <div
              className="my-1 h-1.5 w-36 rounded-full"
              style={{ background: "linear-gradient(90deg,#e5e5e5,#5eead4,#0f766e)" }}
            />
            <div>{t("homeWorldMapLegendDesc", { unit: DOT_UNIT })}</div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-sm bg-[#d4d4d4]" />
              {t("homeWorldMapNoData")}
            </div>
          </div>
          <div className="pointer-events-none absolute bottom-4 right-4 hidden text-[10px] text-slate-500 sm:block">
            {t("homeWorldMapNote")}
          </div>
        </>
      )}
    </div>
  );
}







/**
 * 国家代理地图 · 几何与绘制（纯逻辑，不含 React）
 *
 * 复用首页 world-map 的 GeoJSON 与多边形命中判定；投影、取景、绘制都在本文件：
 *  - 纬度截断放宽到 ±84°：格陵兰、俄罗斯北岸保持原形（首页的 ±78° 会把极北压成直线）；
 *  - 陆地面积过小的国家在最大岛屿质心画圆点，世界尺度下看得见、点得中；
 *  - 每个国家的 Path2D 随取景结果缓存，重绘只做 fill / stroke，悬停走独立的覆盖层。
 */
import {
  countryAtPoint,
  ringArea,
  type CountryShape,
  type WorldGeo,
} from "@/features/home/components/world-map";
import type { CountryAgentStatus } from "@/lib/services/partner-agents";
import { STATUS_META } from "./agentStatus";

/** 地图需要的最少字段：名录卡片与详情页卡片都满足 */
export interface MapCountry {
  code: string;
  name: string;
  status: CountryAgentStatus;
}

export interface PlacedCountry extends CountryShape {
  /** 解析出的 ISO2；对不上任何国家 / 地区时为空串（争议地区、无主小岛） */
  code: string;
  /** 最大岛屿的质心（经纬度），小国圆点画在这里 */
  lng: number;
  lat: number;
  /** 投影后的陆地面积（px²） */
  area: number;
}

export interface CountryMarker {
  code: string;
  x: number;
  y: number;
}

export interface MapModel {
  width: number;
  height: number;
  /** 经纬度 → 画布像素（CSS px） */
  toX: (lng: number) => number;
  toY: (lat: number) => number;
  /** 有陆地数据的矩形范围，经纬网只画在这里面 */
  frame: { left: number; top: number; right: number; bottom: number };
  shapes: PlacedCountry[];
  /** 小国圆点（已做过防重叠排布） */
  markers: CountryMarker[];
  /** 圆点半径（px），随地图大小缩放 */
  markerRadius: number;
  markerOf: Map<string, CountryMarker>;
  shapeOf: Map<string, PlacedCountry>;
  /** 画得出但很小、不好点的国家：命中判定放宽 */
  small: PlacedCountry[];
  /** shape.key → 缓存的路径 */
  paths: Map<string, Path2D>;
}

/**
 * 陆地面积低于此值（px²）的国家改画圆点——以世界宽 794px（桌面尺寸）为基准，随地图大小等比缩放，
 * 所以手机和桌面上是同一批国家。基准下的实测：摩纳哥 / 新加坡 / 马耳他 < 1，卢森堡 2，塞浦路斯 3，
 * 牙买加 / 卡塔尔 4，科索沃 7，台湾 14。取 6：只替换真正画不出来的，科索沃、科威特、以色列这一档仍保留真实形状。
 */
const MARKER_AREA = 6;
const REF_WORLD_WIDTH = 794;
const MARKER_RADIUS = 3.3;
/** 圆点之间的最小间距（px），加勒比、南太平洋的小岛国靠这个才不糊成一团 */
const MARKER_GAP = 11;
/** 圆点尺寸与间距随地图缩放的上下限：太小点不中，太大盖住邻国 */
const MARKER_SCALE_RANGE: [number, number] = [0.72, 1.15];
/** 面积低于此值的小国，点击判定向外放宽，免得非得点中那一两个像素 */
const SMALL_AREA = 60;
const SMALL_HIT_PADDING = 3;
/** 圆点命中的最小距离（px） */
const MARKER_HIT_RADIUS = 8;

const MAX_LAT = 84;
const NO_DATA_FILL = "#e9eef4";
const DIM_FILL = "#eef2f6";
const DIM_STROKE = "#d5dde6";
const DIM_DOT = "#b6c2d0";
const GRATICULE = "rgba(100,116,139,0.11)";
const SELECT_STROKE = "#0f172a";

/**
 * 地图数据里没有 ISO 码的国家（Natural Earth 标 -99）：按英文名兜底。
 * 不走运行时国名表——那张表是异步加载的，冷启动时法国、挪威也会对不上号。
 */
const NO_ISO_CODES: Record<string, string> = { France: "FR", Norway: "NO", Kosovo: "XK", Taiwan: "TW" };

const mercX = (lng: number) => (lng + 180) / 360;
const mercY = (lat: number) => {
  const r = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + r / 2)) / Math.PI) / 2;
};

interface Bounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
/** 投影后的世界范围只取决于 GeoJSON，按数据对象缓存一次 */
const boundsCache = new WeakMap<WorldGeo, Bounds>();

function worldBounds(geo: WorldGeo): Bounds {
  const cached = boundsCache.get(geo);
  if (cached) return cached;
  const b: Bounds = { x0: 1, x1: 0, y0: 1, y1: 0 };
  for (const f of geo.features) {
    for (const ring of f.rings) {
      for (const [lng, lat] of ring) {
        const x = mercX(lng);
        const y = mercY(lat);
        if (x < b.x0) b.x0 = x;
        if (x > b.x1) b.x1 = x;
        if (y < b.y0) b.y0 = y;
        if (y > b.y1) b.y1 = y;
      }
    }
  }
  boundsCache.set(geo, b);
  return b;
}

/** 圆点两两推开：迭代次数固定，结果只取决于初始位置，同一尺寸下不会抖动 */
function spreadMarkers(markers: CountryMarker[], gap: number): void {
  for (let pass = 0; pass < 12; pass++) {
    let moved = false;
    for (let i = 0; i < markers.length; i++) {
      for (let j = i + 1; j < markers.length; j++) {
        const a = markers[i];
        const b = markers[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= gap) continue;
        if (d < 0.001) {
          // 完全重合时按固定的角度错开
          const angle = ((i * 7 + j * 13) % 12) * (Math.PI / 6);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          d = 1;
        }
        const push = (gap - d) / 2 + 0.1;
        const ux = dx / d;
        const uy = dy / d;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/** 投影 + 取景 + 建路径：尺寸、数据变化时重建，其余时候复用 */
export function buildModel(geo: WorldGeo, countries: MapCountry[], width: number, height: number): MapModel {
  const byCode = new Map(countries.map((c) => [c.code, c]));
  const byName = new Map(countries.map((c) => [c.name, c]));
  const b = worldBounds(geo);

  // 窄屏（手机）上四周留白收紧：世界地图的宽度是瓶颈，省下的每一像素都让国家更大、更好点
  const narrow = width < 480;
  const padX = narrow ? 6 : Math.max(14, width * 0.03);
  const padY = narrow ? 8 : Math.max(12, height * 0.04);
  const scale = Math.min((width - padX * 2) / (b.x1 - b.x0 || 1), (height - padY * 2) / (b.y1 - b.y0 || 1));
  const ox = (width - (b.x1 - b.x0) * scale) / 2 - b.x0 * scale;
  const oy = (height - (b.y1 - b.y0) * scale) / 2 - b.y0 * scale;
  const toX = (lng: number) => ox + mercX(lng) * scale;
  const toY = (lat: number) => oy + mercY(lat) * scale;

  // 圆点的判定与尺寸都随世界宽度等比缩放：手机上同一批国家是圆点，只是画得小一点、挨得紧一点
  const worldRatio = ((b.x1 - b.x0) * scale) / REF_WORLD_WIDTH;
  const markerArea = MARKER_AREA * worldRatio * worldRatio;
  const markerScale = Math.min(MARKER_SCALE_RANGE[1], Math.max(MARKER_SCALE_RANGE[0], worldRatio));
  const markerRadius = MARKER_RADIUS * markerScale;

  const shapes: PlacedCountry[] = [];
  const markers: CountryMarker[] = [];
  const paths = new Map<string, Path2D>();

  for (const f of geo.features) {
    const alias = NO_ISO_CODES[f.en];
    const code =
      f.iso && byCode.has(f.iso)
        ? f.iso
        : alias && byCode.has(alias)
          ? alias
          : (byName.get(f.zh)?.code ?? "");

    const path = new Path2D();
    const rings: number[][][] = [];
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    let area = 0;
    for (const ring of f.rings) {
      const pr: number[][] = [];
      ring.forEach(([lng, lat], i) => {
        const X = toX(lng);
        const Y = toY(lat);
        pr.push([X, Y]);
        if (X < bx0) bx0 = X;
        if (X > bx1) bx1 = X;
        if (Y < by0) by0 = Y;
        if (Y > by1) by1 = Y;
        if (i === 0) path.moveTo(X, Y);
        else path.lineTo(X, Y);
      });
      path.closePath();
      area += Math.abs(ringArea(pr));
      rings.push(pr);
    }
    const key = f.iso || f.en;
    paths.set(key, path);
    shapes.push({
      key,
      iso: f.iso,
      en: f.en,
      zh: f.zh,
      rings,
      bbox: { x0: bx0, y0: by0, x1: bx1, y1: by1 },
      code,
      lng: f.lng,
      lat: f.lat,
      area,
    });
    if (code && area < markerArea) markers.push({ code, x: toX(f.lng), y: toY(f.lat) });
  }

  spreadMarkers(markers, MARKER_GAP * markerScale);

  return {
    width,
    height,
    toX,
    toY,
    frame: { left: ox + b.x0 * scale, top: oy + b.y0 * scale, right: ox + b.x1 * scale, bottom: oy + b.y1 * scale },
    shapes,
    markers,
    markerRadius,
    markerOf: new Map(markers.map((m) => [m.code, m])),
    shapeOf: new Map(shapes.filter((s) => s.code).map((s) => [s.code, s])),
    small: shapes.filter((s) => s.code && s.area >= markerArea && s.area < SMALL_AREA * worldRatio * worldRatio),
    paths,
  };
}

/** 画布按设备像素比铺满，返回已校正变换的上下文（改 width 会重置状态，所以每次都重设） */
export function prepareCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function drawOcean(ctx: CanvasRenderingContext2D, model: MapModel): void {
  const { width, height, toX, toY, frame } = model;
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#f7fafd");
  sky.addColorStop(1, "#e8eef6");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // 经纬网：每 30° 一条，裁在陆地数据范围内
  ctx.save();
  ctx.beginPath();
  ctx.rect(frame.left, frame.top, frame.right - frame.left, frame.bottom - frame.top);
  ctx.clip();
  ctx.strokeStyle = GRATICULE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lng = -180; lng <= 180; lng += 30) {
    const x = Math.round(toX(lng)) + 0.5;
    ctx.moveTo(x, frame.top);
    ctx.lineTo(x, frame.bottom);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = Math.round(toY(lat)) + 0.5;
    ctx.moveTo(frame.left, y);
    ctx.lineTo(frame.right, y);
  }
  ctx.stroke();
  ctx.restore();
}

export interface DrawOptions {
  selectedCode: string | null;
  /** 图例聚焦的状态；null 表示不筛选 */
  focus: CountryAgentStatus | null;
}

export function drawBase(
  ctx: CanvasRenderingContext2D,
  model: MapModel,
  countries: MapCountry[],
  options: DrawOptions
): void {
  const byCode = new Map(countries.map((c) => [c.code, c]));
  const { selectedCode, focus } = options;
  ctx.clearRect(0, 0, model.width, model.height);
  drawOcean(ctx, model);

  // 填充一遍、描边一遍：边线不会压到相邻国家的填充上
  for (const s of model.shapes) {
    const card = s.code ? byCode.get(s.code) : undefined;
    const dimmed = Boolean(focus && (!card || card.status !== focus));
    ctx.fillStyle = !card ? NO_DATA_FILL : dimmed ? DIM_FILL : STATUS_META[card.status].fill;
    const path = model.paths.get(s.key);
    if (path) ctx.fill(path, "evenodd");
  }
  for (const s of model.shapes) {
    const card = s.code ? byCode.get(s.code) : undefined;
    if (!card) continue;
    const path = model.paths.get(s.key);
    if (!path) continue;
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = focus && card.status !== focus ? DIM_STROKE : STATUS_META[card.status].stroke;
    ctx.stroke(path);
  }

  // 选中的国家：深色外描 + 柔光，压在所有边线之上
  const selectedShape = selectedCode ? model.shapeOf.get(selectedCode) : undefined;
  if (selectedShape) {
    const path = model.paths.get(selectedShape.key);
    if (path) {
      ctx.save();
      ctx.shadowColor = "rgba(15,23,42,0.45)";
      ctx.shadowBlur = 8;
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = SELECT_STROKE;
      ctx.stroke(path);
      ctx.restore();
    }
  }

  for (const m of model.markers) {
    const card = byCode.get(m.code);
    if (!card) continue;
    if (card.status === "open") continue;
    const dimmed = Boolean(focus && card.status !== focus);
    const selected = m.code === selectedCode;
    const r = selected ? model.markerRadius * 1.4 : model.markerRadius;
    ctx.beginPath();
    ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
    // 小国圆点只标记已有代理 / 审核中的席位；招募中的小国不在地图上撒橙黄点，从右侧列表选择。
    ctx.fillStyle = dimmed ? DIM_DOT : STATUS_META[card.status].dot;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    if (selected) {
      ctx.beginPath();
      ctx.arc(m.x, m.y, r + 2.4, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = SELECT_STROKE;
      ctx.stroke();
    }
  }
}

/** 悬停高亮画在独立覆盖层上：鼠标划过只重画这一个国家 */
export function drawHover(ctx: CanvasRenderingContext2D, model: MapModel, code: string | null): void {
  ctx.clearRect(0, 0, model.width, model.height);
  if (!code) return;
  const marker = model.markerOf.get(code);
  if (marker) {
    ctx.beginPath();
    ctx.arc(marker.x, marker.y, model.markerRadius * 2.1, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(15,23,42,0.12)";
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = SELECT_STROKE;
    ctx.stroke();
    return;
  }
  const s = model.shapeOf.get(code);
  if (!s) return;
  const path = model.paths.get(s.key);
  if (!path) return;
  ctx.fillStyle = "rgba(15,23,42,0.08)";
  ctx.fill(path, "evenodd");
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = SELECT_STROKE;
  ctx.stroke(path);
}

/** 点到矩形的最短距离；点在矩形内为 0 */
function distanceToBox(x: number, y: number, box: PlacedCountry["bbox"]): number {
  const dx = Math.max(box.x0 - x, 0, x - box.x1);
  const dy = Math.max(box.y0 - y, 0, y - box.y1);
  return Math.hypot(dx, dy);
}

/** 屏幕坐标 → 国家代码。依次认国土多边形、小国放宽判定、小国圆点；对不上国家 / 地区时返回 null */
export function hitTest(model: MapModel, x: number, y: number): string | null {
  const shape = countryAtPoint(model.shapes, x, y) as PlacedCountry | null;
  if (shape) return shape.code || null;

  let near: PlacedCountry | null = null;
  let nearDistance = SMALL_HIT_PADDING;
  for (const s of model.small) {
    const d = distanceToBox(x, y, s.bbox);
    if (d < nearDistance) {
      nearDistance = d;
      near = s;
    }
  }
  if (near) return near.code;

  let best: CountryMarker | null = null;
  let bestDistance = Math.max(MARKER_HIT_RADIUS, model.markerRadius * 2.4);
  for (const m of model.markers) {
    const d = Math.hypot(m.x - x, m.y - y);
    if (d < bestDistance) {
      bestDistance = d;
      best = m;
    }
  }
  return best ? best.code : null;
}

/**
 * 世界地图绘制层（Canvas 2D）
 *
 * @module features/home/components/world-draw
 * @description 从 WorldGlowMap.tsx 拆出：把投影后的国家多边形、光点、标签与
 *              选中高亮画到 canvas，并返回命中判定所需的 dots/shapes/dataByKey。
 *              不持有 React 状态。
 */
import { getCountryDisplayName } from "@/shared/data/countryNames";
import { MARKET_ANCHORS } from "../data/market-anchors";
import {
  dotCountOf,
  hashString,
  mulberry32,
  type LabelAnchor,
  FONT_STACK,
  getInkSprite,
  MAX_LABELS,
  mercX,
  mercY,
  ringParts,
  sampleDots,
  shapeKeyOf,
  type CountryDatum,
  type CountryShape,
  type Dot,
  type WorldGeo,
} from "./world-map";
export function drawChart(opts: {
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


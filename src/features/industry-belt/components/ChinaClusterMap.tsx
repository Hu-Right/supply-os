/**
 * 中国产业集群地图（省级 → 市级下钻）
 *
 * @module features/industry-belt/components/ChinaClusterMap
 * @description 手写 Web-Mercator 投影 + SVG Path，零第三方图表依赖：
 *              全国视图用 public/geo/china-provinces.json（省级边界）；
 *              选中省份后按需加载 public/geo/china-cities.json（地级市边界），
 *              点击城市触发 `onSelectCity`。直辖市无地级市划分，保持省轮廓。
 *              两个几何文件首次加载后模块级缓存；省份/城市着色深浅 = 收录集群数量。
 */
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/core/i18n";

export interface ChinaMapProps {
  /** 省份全名 → 集群数量（不含跨省集群） */
  countsByProvince: Record<string, number>;
  /** 当前选中的省份全名（null = 全国视图） */
  selected: string | null;
  onSelectProvince: (name: string | null) => void;
  /** 城市名 → 集群数量（当前省份内）；未传时城市图不着色 */
  cityCounts?: Record<string, number>;
  /** 当前选中的城市（null = 省视图） */
  selectedCity?: string | null;
  onSelectCity?: (name: string | null) => void;
}

interface GeoProperties {
  name: string;
  province?: string;
}
interface GeoGeometry {
  type: "Polygon" | "MultiPolygon";
  coordinates: number[][][] | number[][][][];
}
interface GeoFeature {
  properties: GeoProperties;
  geometry: GeoGeometry;
}
interface GeoCollection {
  type: "FeatureCollection";
  features: GeoFeature[];
}

const MUNICIPALITIES = new Set(["北京市", "天津市", "上海市", "重庆市"]);

/** 多边形坐标 → 统一成 [polygon][ring][point][lon,lat] 形态 */
function ringsOf(geometry: GeoGeometry): number[][][][] {
  return geometry.type === "Polygon"
    ? [geometry.coordinates as number[][][]]
    : (geometry.coordinates as number[][][][]);
}

/** Web-Mercator：纬度 → 纵轴（单位°，经度即横轴°） */
function mercatorY(latDeg: number): number {
  const clamped = Math.max(-85, Math.min(85, latDeg));
  const rad = (clamped * Math.PI) / 180;
  return -(Math.log(Math.tan(Math.PI / 4 + rad / 2)) * 180) / Math.PI;
}

let provinceGeoCache: Promise<GeoCollection> | null = null;
function loadProvinceGeo(): Promise<GeoCollection> {
  provinceGeoCache ??= fetch("/geo/china-provinces.json").then((r) => {
    if (!r.ok) throw new Error(`geo http ${r.status}`);
    return r.json() as Promise<GeoCollection>;
  });
  return provinceGeoCache;
}

let cityGeoCache: Promise<GeoCollection> | null = null;
function loadCityGeo(): Promise<GeoCollection> {
  cityGeoCache ??= fetch("/geo/china-cities.json").then((r) => {
    if (!r.ok) throw new Error(`city geo http ${r.status}`);
    return r.json() as Promise<GeoCollection>;
  });
  return cityGeoCache;
}

const VIEW_W = 1000;
const VIEW_H = 780;
const PADDING = 12;

interface Shape {
  path: string;
}

/** 固定阈值着色：与图例 0 / 1–10 / 11–20 / 21–30 / 31–40 / 41+ 一致 */
function bucketColor(count: number): string {
  if (count <= 0) return "#e2e8f0";
  if (count <= 10) return "#ccfbf1";
  if (count <= 20) return "#99f6e4";
  if (count <= 30) return "#5eead4";
  if (count <= 40) return "#2dd4bf";
  return "#0f766e";
}

/** 一组 feature → path（统一投影、缩放、居中） */
function buildShapes(features: GeoFeature[]): Record<string, Shape> {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const projected = features.map((f) => {
    const polys = ringsOf(f.geometry).map((poly) =>
      poly.map((ring) =>
        ring.map(([lon, lat]) => {
          const x = lon;
          const y = mercatorY(lat);
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          return [x, y] as [number, number];
        }),
      ),
    );
    return { name: f.properties.name, polys };
  });
  const scale = Math.min(
    (VIEW_W - PADDING * 2) / (maxX - minX || 1),
    (VIEW_H - PADDING * 2) / (maxY - minY || 1),
  );
  const offX = (VIEW_W - scale * (minX + maxX)) / 2;
  const offY = (VIEW_H - scale * (minY + maxY)) / 2;
  const toPath = (polys: number[][][][]) =>
    polys
      .map((poly) =>
        poly
          .map((ring) =>
            ring
              .map(([x, y], i) => `${i === 0 ? "M" : "L"}${(scale * x + offX).toFixed(1)},${(scale * y + offY).toFixed(1)}`)
              .join("") + "Z",
          )
          .join(""),
      )
      .join("");
  const out: Record<string, Shape> = {};
  for (const p of projected) out[p.name] = { path: toPath(p.polys) };
  return out;
}

export function ChinaClusterMap({
  countsByProvince,
  selected,
  onSelectProvince,
  cityCounts,
  selectedCity,
  onSelectCity,
}: ChinaMapProps) {
  const { t } = useLocale();
  const [provinceGeo, setProvinceGeo] = useState<GeoCollection | null>(null);
  const [cityGeo, setCityGeo] = useState<GeoCollection | null>(null);
  const [geoError, setGeoError] = useState(false);
  /** 悬浮提示：地区名 + 集群数 + 相对地图的坐标 */
  const [hover, setHover] = useState<{ name: string; count: number; x: number; y: number } | null>(null);
  const requestedRef = useRef(false);

  const isMunicipality = selected != null && MUNICIPALITIES.has(selected);
  const cityMode = selected != null && !isMunicipality;

  useEffect(() => {
    if (requestedRef.current) return;
    requestedRef.current = true;
    loadProvinceGeo().then(setProvinceGeo).catch(() => setGeoError(true));
  }, []);

  // 省视图才加载城市几何，避免全国首屏多下 3MB
  useEffect(() => {
    if (!cityMode) return;
    let cancelled = false;
    loadCityGeo()
      .then((geo) => { if (!cancelled) setCityGeo(geo); })
      .catch(() => { if (!cancelled) setGeoError(true); });
    return () => { cancelled = true; };
  }, [cityMode]);

  /** 当前视图的 feature 集合与计数函数 */
  const view = useMemo(() => {
    if (selected == null) {
      return {
        features: provinceGeo?.features ?? [],
        countOf: (name: string) => countsByProvince[name] ?? 0,
      };
    }
    if (isMunicipality) {
      // 直辖市无地级市：保留省轮廓；点击由父级城市 chips 处理
      const features = (provinceGeo?.features ?? []).filter((f) => f.properties.name === selected);
      return { features, countOf: () => countsByProvince[selected] ?? 0 };
    }
    const features = (cityGeo?.features ?? []).filter((f) => f.properties.province === selected);
    return {
      features,
      countOf: (name: string) => (cityCounts ? cityCounts[name] ?? 0 : 0),
    };
  }, [selected, isMunicipality, provinceGeo, cityGeo, countsByProvince, cityCounts]);

  const shapes = useMemo(
    () => (view.features.length > 0 ? buildShapes(view.features) : null),
    [view.features],
  );

  const loading = selected == null ? !provinceGeo : cityMode ? !cityGeo : false;

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="sos-map-svg w-full max-h-[340px]"
        role="img"
        aria-label={t("beltMapAriaLabel")}
        onMouseLeave={() => setHover(null)}
      >
      {geoError && (
        <text x={VIEW_W / 2} y={VIEW_H / 2} textAnchor="middle" className="sos-map-error">
          {t("beltMapGeoError")}
        </text>
      )}
      {!geoError && loading && (
        <text x={VIEW_W / 2} y={VIEW_H / 2} textAnchor="middle" className="sos-map-error">
          …
        </text>
      )}
      {!geoError && !loading && shapes &&
        view.features.map((f) => {
          const shape = shapes[f.properties.name];
          if (!shape) return null;
          const name = f.properties.name;
          const count = view.countOf(name);
          const isSelected = cityMode ? selectedCity === name : false;
          const isHovered = hover?.name === name;
          return (
            <path
              key={`${f.properties.province ?? "p"}-${name}`}
              d={shape.path}
              fill={bucketColor(count)}
              stroke={isSelected ? "#0f766e" : isHovered ? "#0f766e" : "#64748b"}
              strokeWidth={isSelected ? 2.2 : isHovered ? 1.6 : 0.9}
              strokeOpacity={isSelected || isHovered ? 1 : 0.85}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className={`sos-map-prov${count === 0 ? " sos-map-zero" : ""}${isSelected ? " sos-map-selected" : ""}`}
              role="button"
              aria-label={`${name}，收录集群 ${count} 个`}
              onMouseMove={(e) => {
                const rect = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!rect) return;
                setHover({ name, count, x: e.clientX - rect.left, y: e.clientY - rect.top });
              }}
              onClick={() => {
                if (selected == null) onSelectProvince(count > 0 ? name : null);
                else if (cityMode && onSelectCity) onSelectCity(isSelected ? null : name);
              }}
            >
              <title>{`${name} · ${t("beltMapTotalCount", { n: count })}`}</title>
            </path>
          );
        })}
      </svg>
      {hover && (
        <div
          className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md bg-slate-900/90 px-2 py-1 text-2xs font-bold text-white shadow-lg"
          style={{
            left: hover.x,
            top: hover.y,
            transform: hover.y < 44 ? "translate(-50%, 10%)" : "translate(-50%, -130%)",
          }}
        >
          {hover.name} · {t("beltMapTotalCount", { n: hover.count })}
        </div>
      )}
    </div>
  );
}

ChinaClusterMap.displayName = "ChinaClusterMap";

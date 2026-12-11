/**
 * 中国产业集群地图（省级行政区着色 + 点击下钻）
 * China Cluster Map
 *
 * @module features/industry-belt/components/ChinaClusterMap
 * @description 手写 Web-Mercator 投影 + SVG Path 的省级行政区着色地图，零第三方图表依赖：
 *              几何来自 public/geo/china-provinces.json（省级行政区标准 GeoJSON，
 *              来源 github.com/longwosion/geojson-map-china，坐标为 GCJ-02 经纬度数组），
 *              首次加载后模块级缓存。省份着色深浅 = 收录集群数量；点击省份触发下钻。
 *              计数由页面层传入（兵团数据并入新疆着色）。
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
}

interface GeoPosition {
  name: string;
}
interface GeoGeometry {
  type: "Polygon" | "MultiPolygon";
  coordinates: number[][][] | number[][][][];
}
interface GeoFeature {
  properties: GeoPosition;
  geometry: GeoGeometry;
}
interface GeoCollection {
  type: "FeatureCollection";
  features: GeoFeature[];
}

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

/** 几何加载缓存（整站共用一份） */
let geoCache: Promise<GeoCollection> | null = null;
function loadGeo(): Promise<GeoCollection> {
  geoCache ??= fetch("/geo/china-provinces.json").then((r) => {
    if (!r.ok) throw new Error(`geo http ${r.status}`);
    return r.json() as Promise<GeoCollection>;
  });
  return geoCache;
}

/** ViewBox 尺寸（留白 12） */
const VIEW_W = 1000;
const VIEW_H = 780;
const PADDING = 12;

/** 省份名 → path（几何加载后构建一次） */
interface ProvinceShape {
  path: string;
}

export function ChinaClusterMap({ countsByProvince, selected, onSelectProvince }: ChinaMapProps) {
  const { t } = useLocale();
  const [geo, setGeo] = useState<GeoCollection | null>(null);
  const [geoError, setGeoError] = useState(false);
  const requestedRef = useRef(false);

  useEffect(() => {
    if (requestedRef.current) return;
    requestedRef.current = true;
    loadGeo()
      .then(setGeo)
      .catch(() => setGeoError(true));
  }, []);

  const shapes = useMemo(() => {
    if (!geo) return null;
    // 先投影到 Mercator 度数空间，求包络后统一缩放居中
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const projected = geo.features.map((f) => {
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
    const scale = Math.min((VIEW_W - PADDING * 2) / (maxX - minX), (VIEW_H - PADDING * 2) / (maxY - minY));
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
    const out: Record<string, ProvinceShape> = {};
    for (const p of projected) {
      out[p.name] = { path: toPath(p.polys) };
    }
    return out;
  }, [geo]);

  const maxCount = useMemo(() => Math.max(1, ...Object.values(countsByProvince)), [countsByProvince]);
  const countOf = useMemo(() => {
    return (name: string) => {
      let n = countsByProvince[name] ?? 0;
      // 兵团无独立几何，计数并入新疆着色
      if (name === "新疆维吾尔自治区") n += countsByProvince["新疆生产建设兵团"] ?? 0;
      return n;
    };
  }, [countsByProvince]);

  const bucketColor = (count: number) => {
    if (count <= 0) return "var(--sos-zero, #f1f5f9)";
    const steps = ["#ccfbf1", "#99f6e4", "#5eead4", "#14b8a6", "#0d9488", "#0f766e"];
    const idx = Math.min(steps.length - 1, Math.floor(((count - 1) / maxCount) * steps.length));
    return steps[idx];
  };

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className="sos-map-svg"
      role="img"
      aria-label={t("beltMapAriaLabel")}
    >
      {geoError && (
        <text x={VIEW_W / 2} y={VIEW_H / 2} textAnchor="middle" className="sos-map-error">
          {t("beltMapGeoError")}
        </text>
      )}
      {!geo && !geoError && (
        <text x={VIEW_W / 2} y={VIEW_H / 2} textAnchor="middle" className="sos-map-error">
          …
        </text>
      )}
      {geo &&
        shapes &&
        geo.features.map((f) => {
          const shape = shapes[f.properties.name];
          if (!shape) return null;
          const count = countOf(f.properties.name);
          const isSelected = selected === f.properties.name;
          return (
            <path
              key={f.properties.name}
              d={shape.path}
              fill={bucketColor(count)}
              stroke={isSelected ? "#0f766e" : "#ffffff"}
              strokeWidth={isSelected ? 2.5 : 0.8}
              className={`sos-map-prov${count === 0 ? " sos-map-zero" : ""}${isSelected ? " sos-map-selected" : ""}`}
              role="button"
              aria-label={`${f.properties.name}，收录集群 ${count} 个`}
              onClick={() => onSelectProvince(count > 0 ? f.properties.name : null)}
            >
              <title>{`${f.properties.name} · ${t("beltMapTotalCount", { n: count })}`}</title>
            </path>
          );
        })}
    </svg>
  );
}

ChinaClusterMap.displayName = "ChinaClusterMap";

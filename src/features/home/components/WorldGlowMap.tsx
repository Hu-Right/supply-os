"use client";

/**
 * 全球商机光点图 — 点密度 / 夜景灯光（组件层）
 *
 * @module features/home/components/WorldGlowMap
 * @description 每个国家按「有效商机数量」撒出成比例的光点（1 点 ≈ DOT_UNIT 条）。
 *              几何/采样/命中判定在 `world-map.ts`（纯逻辑，有单测），
 *              Canvas 绘制在 `world-draw.ts`；本文件只负责状态、交互与挂载。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/core/i18n";
import { getCountryDisplayName, initCountryNames } from "@/shared/data/countryNames";
import {
  buildWorld,
  countryAtPoint,
  DOT_UNIT,
  findNearestDot,
  loadWorld,
  type CountryDatum,
  type CountryShape,
  type Dot,
  type SelectedCountry,
  type WorldGeo,
} from "./world-map";
import { drawChart } from "./world-draw";

// 兼容旧导入路径（单测与外部调用从组件文件取这些纯函数）
export { countryAtPoint, findNearestDot, shapeKeyOf, type CountryShape, type Dot, type SelectedCountry } from "./world-map";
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
            {t("chartUiMapTooltipCount", { n: tip.count.toLocaleString("en-US") })} · {tip.pct.toFixed(1)}%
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








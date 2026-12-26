"use client";

// i18n-allow-file: 公开国家代理名录的世界地图画布（中文主站页面）
/**
 * 国家代理地图画布
 *
 * 两层 canvas：底层画全部国家（选中、图例筛选、尺寸变化时重画），
 * 顶层只画鼠标悬停的那一个国家，划过地图不会整图重绘。
 * 图例同时是筛选器：点某一种状态，地图上只突出这一类，再点一次取消。
 * 加载 GeoJSON 时同时等国名对照表（与首页地图一致），避免冷启动时按中文名兜底的国家对不上号。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/shared/utils";
import { initCountryNames } from "@/shared/data/countryNames";
import { buildWorld, loadWorld, type WorldGeo } from "@/features/home/components/world-map";
import type { CountryAgentCard, CountryAgentStatus } from "@/lib/services/partner-agents";
import {
  buildModel,
  drawBase,
  drawHover,
  hitTest,
  prepareCanvas,
  type MapCountry,
  type MapModel,
} from "./agent-map";
import { STATUS_META, STATUS_ORDER } from "./agentStatus";

export interface AgentMapCanvasProps {
  countries: (MapCountry & { industries?: CountryAgentCard["industries"] })[];
  /** 各状态的国家数，显示在图例上 */
  counts: Record<CountryAgentStatus, number>;
  selectedCode: string | null;
  /** 图例聚焦的状态；null 表示不筛选 */
  focus: CountryAgentStatus | null;
  onSelect: (code: string) => void;
  onFocusChange: (status: CountryAgentStatus | null) => void;
  className?: string;
}

interface HoverState {
  code: string;
  x: number;
  y: number;
}

export default function AgentMapCanvas({
  countries,
  counts,
  selectedCode,
  focus,
  onSelect,
  onFocusChange,
  className,
}: AgentMapCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const hoverRef = useRef<HTMLCanvasElement>(null);
  const modelRef = useRef<MapModel | null>(null);
  const [geo, setGeo] = useState<WorldGeo | null>(null);
  const [model, setModel] = useState<MapModel | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<HoverState | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    Promise.all([loadWorld(), initCountryNames()])
      .then(([raw]) => {
        if (!cancelled) setGeo(buildWorld(raw));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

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

  // 取景 + 建路径只在尺寸或数据变化时做；选中、筛选、悬停都复用同一份路径
  useEffect(() => {
    if (!geo || !size.w || !size.h) return;
    const next = buildModel(geo, countries, size.w, size.h);
    modelRef.current = next;
    setModel(next);
  }, [geo, countries, size]);

  useEffect(() => {
    if (!model) return;
    const canvas = baseRef.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, model.width, model.height);
    if (ctx) drawBase(ctx, model, countries, { selectedCode, focus });
  }, [model, countries, selectedCode, focus]);

  useEffect(() => {
    if (!model) return;
    const canvas = hoverRef.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, model.width, model.height);
    if (ctx) drawHover(ctx, model, hover?.code ?? null);
  }, [model, hover?.code]);

  const onMove = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
    const model = modelRef.current;
    if (!model) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const code = hitTest(model, x, y);
    // 提示框不贴边：左右各留出半个宽度
    const tipX = Math.min(Math.max(x, 76), model.width - 76);
    setHover((prev) => {
      if (prev && prev.code === code) {
        return prev.x === tipX && prev.y === y ? prev : { code, x: tipX, y };
      }
      return code ? { code, x: tipX, y } : null;
    });
  }, []);

  const onClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>) => {
      const model = modelRef.current;
      if (!model) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const code = hitTest(model, event.clientX - rect.left, event.clientY - rect.top);
      if (code) onSelect(code);
    },
    [onSelect]
  );

  const hovered = hover ? countries.find((c) => c.code === hover.code) : undefined;

  return (
    // 图例在窄屏上排在地图下方（盖在 300px 宽的地图上会挡住半个世界），sm 起浮在地图左下角
    <div className={cn("relative flex flex-col", className)}>
      <div ref={wrapRef} className="relative min-h-0 flex-1 overflow-hidden rounded-xl">
        <canvas ref={baseRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
        <canvas
          ref={hoverRef}
          onClick={onClick}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
          role="img"
          aria-label="全球国家行业代理分布地图，点击国家查看详情"
          className={cn("absolute inset-0 h-full w-full", hovered ? "cursor-pointer" : "cursor-default")}
        />

        {hovered ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute z-20 max-w-[280px] -translate-x-1/2 -translate-y-[calc(100%+12px)] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-xl"
            style={{ left: hover?.x, top: hover?.y }}
          >
            <div className="font-semibold text-slate-900">{hovered.name}</div>
            <div className={cn("mt-0.5 flex items-center gap-1.5", STATUS_META[hovered.status].text)}>
              <span className="h-2 w-2 rounded-full" style={{ background: STATUS_META[hovered.status].dot }} />
              {STATUS_META[hovered.status].label}
              <span className="text-slate-400">{hovered.code}</span>
            </div>
            {hovered.industries?.filter((i) => i.status === "active").slice(0, 2).map((i) => (
              <div key={i.boardId} className="mt-1 whitespace-normal text-[11px] leading-4 text-slate-600">
                负责：{i.nameZh}
              </div>
            ))}
            {(hovered.industries?.filter((i) => i.status === "pending").length ?? 0) > 0 ? (
              <div className="mt-1 text-[11px] leading-4 text-amber-700">
                {hovered.industries!.filter((i) => i.status === "pending").length} 个行业申请审核中
              </div>
            ) : null}
          </div>
        ) : null}

        {!geo && !failed ? (
          <div className="absolute inset-0 grid place-items-center bg-slate-50 text-xs text-slate-500">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              地图加载中…
            </span>
          </div>
        ) : null}
        {failed ? (
          <div className="absolute inset-0 grid place-items-center bg-slate-50 text-xs text-slate-500">
            <span className="inline-flex items-center gap-3">
              地图加载失败
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                重试
              </button>
            </span>
          </div>
        ) : null}
      </div>

      {geo && !failed ? (
        <>
          <div
            role="group"
            aria-label="按代理状态筛选"
            className="mt-2 grid grid-cols-2 gap-1 sm:absolute sm:bottom-3 sm:left-3 sm:z-10 sm:mt-0 sm:flex sm:flex-wrap sm:rounded-xl sm:border sm:border-slate-200/80 sm:bg-white/90 sm:p-1 sm:shadow-sm sm:backdrop-blur-sm"
          >
            {STATUS_ORDER.map((status) => {
              const active = focus === status;
              const meta = STATUS_META[status];
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={active}
                  title={active ? `取消只看${meta.label}` : `只看${meta.label}`}
                  onClick={() => onFocusChange(active ? null : status)}
                  className={cn(
                    "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition-colors sm:justify-start",
                    active
                      ? "border-transparent bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 sm:border-transparent sm:bg-transparent"
                  )}
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: meta.dot }} />
                  {meta.label}
                  <span className={cn("tabular-nums", active ? "text-slate-300" : "text-slate-400")}>{counts[status]}</span>
                </button>
              );
            })}
          </div>
          <p className="pointer-events-none absolute bottom-3.5 right-4 z-10 hidden text-[11px] text-slate-500 sm:block">
            点击国家查看详情 · 小国可从右侧列表选择
          </p>
        </>
      ) : null}
    </div>
  );
}

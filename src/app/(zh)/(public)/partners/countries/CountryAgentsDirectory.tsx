"use client";

// i18n-allow-file: 公开国家代理目录（中文主站页面）
/**
 * 全球国家代理 · 地图式名录
 *
 * 复用主站首页世界地图的 /world-map.json 与投影逻辑，用颜色表达每个国家的代理状态；
 * 点击国家后在右侧查看详情 / 申请入口；不再把 250 个国家摊成一长串卡片。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  buildWorld,
  countryAtPoint,
  loadWorld,
  mercX,
  mercY,
  type CountryShape,
  type WorldGeo,
} from "@/features/home/components/world-map";
import type { CountryAgentCard, CountryAgentSummary, CountryAgentStatus } from "@/lib/services/partner-agents";

const STATUS_META: Record<CountryAgentStatus, { label: string; fill: string; badge: string }> = {
  active: { label: "已入驻", fill: "#0d9488", badge: "bg-teal-50 text-teal-700 ring-teal-200" },
  pending: { label: "审核中", fill: "#60a5fa", badge: "bg-blue-50 text-blue-700 ring-blue-200" },
  open: { label: "招募中", fill: "#fcd34d", badge: "bg-amber-50 text-amber-700 ring-amber-200" },
  unavailable: { label: "暂未开放", fill: "#cbd5e1", badge: "bg-slate-100 text-slate-500 ring-slate-200" },
};

const LEGEND: CountryAgentStatus[] = ["active", "pending", "open", "unavailable"];

function drawMap(
  canvas: HTMLCanvasElement,
  geo: WorldGeo,
  countries: CountryAgentCard[],
  width: number,
  height: number,
  selectedCode: string | null
): CountryShape[] {
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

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
  const padX = Math.max(16, width * 0.025);
  const padY = Math.max(14, height * 0.035);
  const scale = Math.min((width - padX * 2) / (x1 - x0), (height - padY * 2) / (y1 - y0));
  const ox = (width - (x1 - x0) * scale) / 2 - x0 * scale;
  const oy = (height - (y1 - y0) * scale) / 2 - y0 * scale;
  const px = (lng: number) => ox + mercX(lng) * scale;
  const py = (lat: number) => oy + mercY(lat) * scale;

  const byCode = new Map(countries.map((c) => [c.code, c]));
  const byName = new Map(countries.map((c) => [c.name, c]));
  const shapes: CountryShape[] = [];

  for (const f of geo.features) {
    const code = f.iso && byCode.has(f.iso) ? f.iso : byName.get(f.zh)?.code;
    const card = code ? byCode.get(code) : undefined;
    const key = f.iso || f.en;
    const selected = Boolean(code && selectedCode === code);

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
    shapes.push({ key, iso: f.iso, en: f.en, zh: f.zh, rings: projected, bbox: { x0: bx0, y0: by0, x1: bx1, y1: by1 } });

    ctx.fillStyle = card ? STATUS_META[card.status].fill : "#e2e8f0";
    ctx.fill(path, "evenodd");
    ctx.strokeStyle = selected ? "#0f172a" : "rgba(51,65,85,0.32)";
    ctx.lineWidth = selected ? 1.6 : 0.55;
    ctx.stroke(path);
  }
  return shapes;
}

export default function CountryAgentsDirectory({
  countries,
  summary,
}: {
  countries: CountryAgentCard[];
  summary: CountryAgentSummary;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shapesRef = useRef<CountryShape[]>([]);
  const [geo, setGeo] = useState<WorldGeo | null>(null);
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const byCode = useMemo(() => new Map(countries.map((c) => [c.code, c])), [countries]);
  const selected = selectedCode ? byCode.get(selectedCode) || null : null;

  useEffect(() => {
    let cancelled = false;
    loadWorld()
      .then((raw) => {
        if (!cancelled) setGeo(buildWorld(raw));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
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
    const canvas = canvasRef.current;
    if (!geo || !canvas || !size.w || !size.h) return;
    shapesRef.current = drawMap(canvas, geo, countries, size.w, size.h, selectedCode);
  }, [geo, countries, size, selectedCode]);

  function onMapClick(event: React.MouseEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const shape = countryAtPoint(shapesRef.current, x, y);
    if (!shape) return;
    let code = shape.iso && byCode.has(shape.iso) ? shape.iso : "";
    if (!code) code = countries.find((c) => c.name === shape.zh || c.name === shape.en)?.code || "";
    if (code) setSelectedCode(code);
  }

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return countries
      .filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
      .slice(0, 8);
  }, [countries, search]);

  const status = selected?.status || "open";
  const meta = STATUS_META[status];

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-5 sm:px-6 lg:px-8">
      <header className="rounded-2xl border border-slate-200 bg-white px-5 py-5 sm:px-6">
        <div className="text-xs font-semibold text-teal-700">全球国家代理</div>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">国家代理名录</h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              按国家 / 地区查看国家行业代理入驻情况。国家行业代理负责该国家 / 地区对应行业的招标信息发布。
            </p>
          </div>
          <div className="flex flex-col items-start gap-3 sm:items-end">
            <Link href="/partners/apply" className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-800">
              申请国家行业代理 →
            </Link>
            <div className="flex flex-wrap items-baseline gap-x-7 gap-y-2 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
              <span><b className="mr-1 text-xl font-black text-teal-700">{summary.active}</b>已入驻</span>
              <span><b className="mr-1 text-xl font-black text-amber-600">{summary.open}</b>招募中</span>
              <span><b className="mr-1 text-xl font-black text-blue-700">{summary.pending}</b>审核中</span>
              <span className="text-slate-400">共 {summary.total} 个国家 / 地区</span>
            </div>
          </div>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
            <div>
              <h2 className="text-base font-bold text-slate-900">按国家查看</h2>
              <p className="mt-1 text-xs text-slate-500">点击地图上的国家查看代理情况，颜色代表当前状态。</p>
            </div>
            <label className="relative flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 sm:w-60">
              <span aria-hidden className="text-slate-400">⌕</span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索国家 / 地区"
                className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
                aria-label="搜索国家或地区"
              />
              {matches.length > 0 ? (
                <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                  {matches.map((c) => (
                    <button
                      key={c.code}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setSelectedCode(c.code);
                        setSearch("");
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <span>{c.name}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_META[c.status].badge}`}>{STATUS_META[c.status].label}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </label>
          </div>

          <div className="px-3 pb-5 sm:px-5">
            <div ref={wrapRef} className="relative mt-3 h-[330px] w-full overflow-hidden rounded-xl bg-gradient-to-b from-sky-50 to-slate-50 sm:h-[440px]">
              <canvas
                ref={canvasRef}
                onClick={onMapClick}
                className="absolute inset-0 h-full w-full cursor-pointer"
                aria-label="全球国家代理分布地图，点击国家查看"
              />
              {!geo && !failed ? (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">地图加载中…</div>
              ) : null}
              {failed ? (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">地图加载失败</div>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 px-1 text-xs text-slate-500">
              {LEGEND.map((s) => (
                <span key={s} className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: STATUS_META[s].fill }} />
                  {STATUS_META[s].label}
                </span>
              ))}
              <span className="ml-auto text-slate-400">点击国家 → 右侧查看详情</span>
            </div>
          </div>
        </section>

        <aside className="rounded-2xl border border-slate-200 bg-white p-5">
          {selected ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-400">{selected.code}</div>
                  <h2 className="mt-1 text-2xl font-black text-slate-900">{selected.name}</h2>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset ${meta.badge}`}>{meta.label}</span>
              </div>

              <p className="mt-4 text-xs leading-5 text-slate-500">
                {selected.industries.length === 0
                  ? "该国暂无国家行业代理。"
                  : `已有 ${selected.activeCount} 个行业代理${selected.pendingCount ? `，${selected.pendingCount} 个行业申请审核中` : ""}`}
              </p>

              {selected.industries.length > 0 ? (
                <ul className="mt-3 space-y-2">
                  {selected.industries.slice(0, 8).map((i) => (
                    <li key={i.boardId} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-700">{i.nameZh}</span>
                        <span className="text-slate-400">ISIC {i.code}</span>
                      </div>
                      <div className="mt-1 text-slate-500">
                        {i.status === "active"
                          ? `${i.agentOrg || i.agentName || "已入驻"} · 已发布需求 ${i.demandCount} 条`
                          : i.status === "pending"
                            ? "代理申请审核中"
                            : "暂不可申请"}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
              {selected.industries.length > 8 ? (
                <div className="mt-2 text-xs text-slate-400">另有 {selected.industries.length - 8} 个行业，进入详情查看。</div>
              ) : null}

              <div className="mt-5 flex flex-wrap gap-2">
                {selected.status === "active" ? (
                  <Link href={`/partners/countries/${selected.code}`} className="inline-flex rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800">
                    查看国家板块 →
                  </Link>
                ) : null}
                <Link href={`/partners/apply?country=${selected.code}`} className="inline-flex rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800">
                  申请该国行业代理 →
                </Link>
              </div>
            </>
          ) : (
            <>
              <div className="text-xs font-semibold text-slate-400">国家代理名录</div>
              <h2 className="mt-1 text-xl font-black text-slate-900">选择一个国家</h2>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                点击左侧地图上的国家，或在上方搜索国家名称，查看该国的国家代理入驻情况。
              </p>
              <div className="mt-5 space-y-2 text-xs leading-5 text-slate-500">
                <p><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-teal-600" /> 深绿色：已有国家行业代理</p>
                <p><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-400" /> 黄色：招募中</p>
                <p><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-blue-400" /> 蓝色：代理申请审核中</p>
              </div>
            </>
          )}
        </aside>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 text-xs leading-6 text-slate-500">
        <h2 className="text-sm font-bold text-slate-900">关于国家代理</h2>
        <p className="mt-1">
          国家行业代理按「国家 / 地区 + ISIC 行业大类」设置，负责对应行业的招标信息发布。申请在合作伙伴门户提交，经云境平台审核通过后生效。
        </p>
        <p className="mt-0.5">
          需要查找采购公告？<Link href="/procurement" className="font-semibold text-teal-700 hover:underline">浏览全球商机</Link>
          <span className="mx-2">·</span>
          想成为供应商？<Link href="/supplier" className="font-semibold text-teal-700 hover:underline">进入供应商库</Link>
        </p>
      </div>
    </div>
  );
}

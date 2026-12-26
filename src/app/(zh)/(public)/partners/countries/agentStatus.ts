/**
 * 国家行业代理状态 · 名称与配色
 *
 * 地图填充、小国圆点、徽章、图例共用这一份，改色只改这里。
 * 招募中的填充色刻意比其他状态浅：250 个国家在冷启动时全是招募中，深黄会糊成一片。
 */
import type { CountryAgentStatus } from "@/lib/services/partner-agents";

export interface StatusMeta {
  label: string;
  /** 地图填充 */
  fill: string;
  /** 地图描边 */
  stroke: string;
  /** 圆点 / 小国标记：比填充色深，保证在世界尺度下看得清 */
  dot: string;
  /** 文字色 */
  text: string;
  /** 徽章类名（配合 ring-1 ring-inset） */
  badge: string;
}

export const STATUS_META: Record<CountryAgentStatus, StatusMeta> = {
  active: {
    label: "已入驻",
    fill: "#0d9488",
    stroke: "#0f766e",
    dot: "#0d9488",
    text: "text-teal-700",
    badge: "bg-teal-50 text-teal-700 ring-teal-200",
  },
  pending: {
    label: "审核中",
    fill: "#60a5fa",
    stroke: "#3b82f6",
    dot: "#3b82f6",
    text: "text-blue-700",
    badge: "bg-blue-50 text-blue-700 ring-blue-200",
  },
  open: {
    label: "招募中",
    fill: "#e6f4ef",
    stroke: "#c2e7da",
    dot: "#f59e0b",
    text: "text-amber-700",
    badge: "bg-amber-50 text-amber-700 ring-amber-200",
  },
  unavailable: {
    label: "暂未开放",
    fill: "#cbd5e1",
    stroke: "#94a3b8",
    dot: "#94a3b8",
    text: "text-slate-500",
    badge: "bg-slate-100 text-slate-500 ring-slate-200",
  },
};

/** 展示顺序：已入驻最靠前 */
export const STATUS_ORDER: readonly CountryAgentStatus[] = ["active", "pending", "open", "unavailable"];

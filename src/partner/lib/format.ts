export function pad2(n: number): string {
  return (n < 10 ? "0" : "") + n;
}

export function localISO(d: Date): string {
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

export function todayISO(): string {
  return localISO(new Date());
}

export function addDaysISO(iso: string, delta: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return "—";
  const d = new Date(String(s).length === 10 ? s + "T00:00:00Z" : s);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("zh-CN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function daysLabel(deadline: string | null | undefined, today = todayISO()): string {
  if (!deadline) return "";
  const diff = Math.round((Date.parse(deadline + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86400000);
  if (Number.isNaN(diff)) return "";
  if (diff < 0) return "已截止";
  if (diff === 0) return "今天截止";
  return "还有 " + diff + " 天";
}

export function fmtMoney(amount: number | string | null | undefined, currency: string | null | undefined): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  try {
    return new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return (currency || "") + " " + n.toLocaleString("en-US");
  }
}

export function displayValue(d: { valueAmount: number | null; hideBudget: boolean; currency: string }): string {
  if (d.hideBudget) return "未公开";
  if (d.valueAmount === null || d.valueAmount === undefined) return "未说明";
  return fmtMoney(d.valueAmount, d.currency);
}

export function prettyUrl(u: string): string {
  try {
    const x = new URL(u);
    return x.hostname.replace(/^www\./, "") + (x.pathname === "/" ? "" : x.pathname) + (x.search || "");
  } catch {
    return u;
  }
}

export const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  submitted: "已提交待审核",
  under_review: "审核中",
  need_info: "需修改",
  approved: "待确认发布",
  published: "平台已发布",
  withdrawn: "已撤回",
  expired: "已到期",
  closed: "已关闭",
};

/** 列表/详情展示状态：与主站一致地区分平台已发布、已撤回、已到期、已关闭 */
export function displayDemandStatus(
  status: string,
  closeReason: string | null | undefined,
  quoteDeadlineAt: number | null | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  if (status === "closed") {
    if (closeReason === "withdrawn") return "withdrawn";
    if (closeReason === "expired") return "expired";
    return "closed";
  }
  if (
    status === "published"
    && quoteDeadlineAt != null
    && quoteDeadlineAt <= nowSec
  ) {
    return "expired";
  }
  return status;
}

export function capsLabel(caps: string[]): string {
  const p = caps.includes("publish");
  const c = caps.includes("channel");
  if (p && c) return "发布方 + 渠道商";
  if (p) return "发布方";
  if (c) return "渠道商";
  return "未授权";
}

export function landingPath(caps: string[]): string {
  if (caps.includes("publish")) return "/partner/overview";
  if (caps.includes("channel")) return "/partner/channel";
  return "/partner/no-access";
}

export function accountStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  if (status === "active") return "正常";
  if (status === "pending") return "待审核";
  if (status === "disabled") return "已停用";
  return status;
}

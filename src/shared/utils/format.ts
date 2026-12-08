/**
 * 日期/时间格式化工具（架构评估 C1：消除跨 feature 手写重复）
 *
 * @module shared/utils/format
 * @description 统一收编各处逐字重复的日期格式化：培训期次展示（fmtDate×2）、
 *              支付记录时间（formatUserDateTime）。全部为纯函数、无时区依赖
 *              （沿用各调用点原始语义，不做隐式时区转换）。
 */

/** 通用两位补零 */
function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * 期次/课程日期展示：zh → "YYYY年M月D日"，其他 locale → 本地化短格式。
 * （原 training ScheduleSection/TrainingPaymentModal 逐字重复的 fmtDate）
 */
export function formatScheduleDate(value: string | Date, locale: string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return String(value);
  return locale === "zh"
    ? `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
    : date.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * 支付/解锁记录时间：yyyy-MM-dd HH:mm，空值 → "-"。
 * 无效字符串按原逻辑退回原值（去掉 T 与 .000Z 尾缀）。
 * （原 payment MyRecordsPanel 的 formatUserDateTime）
 */
export function formatDateTimeZh(value?: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.replace("T", " ").replace(".000Z", "");
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * 权益/会员到期日展示：本地化短格式（含年份），解析失败返回原字符串。
 * （原 MembershipStatusPanel/UpgradeConfirmModal/AccountBenefitsCard 逐字重复的 formatDate）
 */
export function formatDateShort(dateStr: string | Date): string {
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return String(dateStr);
  }
}

/**
 * 紧凑数字格式化：≥10000 → "X.X万+"，否则 "N,NNN+"。
 * 用于首页规模数字墙、平台介绍指标等场景。
 * （原 StatsWall/AboutSection 各自重复定义的 formatNumber）
 */
export function formatCompactNumber(num: number): string {
  if (num >= 10000) {
    return `${(num / 10000).toFixed(1)}万+`;
  }
  return num.toLocaleString("en-US") + "+";
}

/**
 * 纯数字格式化（不带+后缀）：用于需要精确数值的场景。
 */
export function formatPlainNumber(num: number): string {
  return num.toLocaleString("en-US");
}

/**
 * 钟点展示：HH:mm（浏览器本地时区）。
 * 用于「更新于 14:32」这类“本页什么时候拉的数”的时刻。
 * 注意：这不是源数据时间，不适用公告侧「统一 UTC / 无真实时刻不臆造」口径
 * （那套口径管的是 notice publish/deadline 字段），这里显示的本来就是读者自己
 * 设备上的拉取瞬间，换算成 UTC 反而没人看得懂。无效日期返回空串，由调用方决定不渲染。
 */
export function formatClockHHmm(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * 截止时间（Unix 秒）→ "yyyy-MM-dd"。收编 rfq 三处逐字重复的 formatDeadline。
 * 关键：各调用点原语义不一致（本地时区 vs UTC、空值回退文案 vs 空串），
 * 因此以选项显式保留差异，避免隐式改变展示结果。
 *
 * @param deadlineSec - Unix 秒级时间戳（<=0 或无效视为空）
 * @param opts.utc - 按 UTC 取值（默认 false，即浏览器本地时区）
 * @param opts.emptyText - 空/无效时的回退文案（默认 "长期有效"）
 */
export function formatDeadlineDateYMD(
  deadlineSec: number | null | undefined,
  opts: { utc?: boolean; emptyText?: string } = {},
): string {
  const { utc = false, emptyText = "长期有效" } = opts;
  if (!deadlineSec || deadlineSec <= 0) return emptyText;
  const d = new Date(deadlineSec * 1000);
  if (Number.isNaN(d.getTime())) return emptyText;
  const year = utc ? d.getUTCFullYear() : d.getFullYear();
  const month = utc ? d.getUTCMonth() : d.getMonth();
  const day = utc ? d.getUTCDate() : d.getDate();
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

/**
 * 货币代码 → 展示符号（未知代码回退原码）。
 * 收编 rfq 详情页与列表路由逐字重复的 symbol 映射（SSOT）。
 */
export function currencySymbol(code: string): string {
  const map: Record<string, string> = { CNY: "¥", USD: "$", EUR: "€", GBP: "£", JPY: "¥", HKD: "HK$" };
  return map[code] || code;
}

/**
 * 订阅/服务标价格式化：符号 + 千分位整数（¥239 / $4,800）。
 * 2026-10-31 收编 membership 四处内联 `${symbol}${x.toLocaleString("en-US")}` 与手写 ¥/$ 三元。
 * 千分位显式钉 en-US：裸 toLocaleString("en-US") 随运行环境变化（fr 会变窄空格分隔），
 * SSR 与客户端环境不同会水合不一致。
 */
export function formatPrice(value: number | string, currency: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return `${currencySymbol(currency)}${n.toLocaleString("en-US")}`;
}

/**
 * 基于字符串哈希的确定性头像色（同一名称永远同色）。
 * 首页优质供应商滚动卡的头像底色（原 ContentColumns 组件文件内联定义，
 * 按「禁止在组件文件内定义可复用工具函数」约定上收到本模块）。
 */
export function avatarColorFromName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 55%, 50%)`;
}


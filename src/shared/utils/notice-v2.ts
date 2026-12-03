/**
 * 新主表 notice 的展示工具（首页/详情共用）
 *
 * @module shared/utils/notice-v2
 * @description 只服务新主表字段（procurement_type 数字枚举、deadline_precision、
 *              timezone_source 数字枚举），不读旧 notice_public 的字符串枚举。
 */
import { formatInTimeZone, NOTICE_DISPLAY_TIME_ZONE } from "@/shared/utils/notice-datetime/format";
import { toUnixMs } from "@/shared/utils/unixTs";

/** procurement_type（0=未知 … 13=其他）→ 双语标签 */
const PROCUREMENT_TYPE_LABELS: Record<number, { zh: string; en: string }> = {
  0: { zh: "未知", en: "Unknown" },
  1: { zh: "公开招标", en: "Open tender" },
  2: { zh: "邀请招标", en: "Invited tender" },
  3: { zh: "询价", en: "Request for quotation" },
  4: { zh: "建议书征询", en: "Request for proposal" },
  5: { zh: "信息征询", en: "Request for information" },
  6: { zh: "意向征询", en: "Expression of interest" },
  7: { zh: "资格预审", en: "Prequalification" },
  8: { zh: "竞争性谈判", en: "Competitive negotiation" },
  9: { zh: "单一来源", en: "Direct award" },
  10: { zh: "框架协议", en: "Framework agreement" },
  11: { zh: "电子竞价", en: "Electronic auction" },
  12: { zh: "设计竞赛", en: "Design contest" },
  13: { zh: "其他", en: "Other" },
};

/**
 * 采购方式标签；0=未知 / 13=其他 都返回空串，调用方据此隐藏徽章。
 *
 * 徽章只表示「采购方式」：13 是「已确认不属于 1~12 的某种其他程序」（含中标/合同公告的阶段占位），
 * 不是一种可展示的方式；显示「其他」会让用户以为我们给出了分类，实际是没分类。
 */
export function procurementTypeLabel(type: number | null | undefined, locale?: string): string {
  const n = Number(type);
  if (!Number.isFinite(n) || n <= 0 || n === 13) return "";
  const item = PROCUREMENT_TYPE_LABELS[n];
  if (!item) return "";
  return locale === "zh" ? item.zh : item.en;
}

/**
 * 截止类型（新枚举）→ i18n 键：只有需要前缀的两类才返回，其余返回 null。
 *
 * 5=报名截止 / 6=框架到期 是 2026-12-03 从旧服务表 `deadline_type`
 * （registration / framework_end）回填的语义（共 10,560 行）；写入侧若不产出这两个值，
 * 新数据会重新落 0，本函数就自然不加前缀——展示不会错，但会丢「报名/框架」的区分。
 */
export function noticeDeadlineTypeLabelKey(
  deadlineType: number | null | undefined,
): "procurement_deadlineRegistration" | "procurement_deadlineFramework" | null {
  const n = Number(deadlineType);
  if (n === 5) return "procurement_deadlineRegistration";
  if (n === 6) return "procurement_deadlineFramework";
  return null;
}

/**
 * 截止时间展示（新主表口径）：
 *   - deadline_precision=1（仅日期）→ 只出日期，不臆造 00:00；
 *   - timezone_source=3（assumed_utc，只有墙上时分）→ 按 UTC 还原；
 *   - 其余按全站统一北京时间展示。
 */
export function formatNoticeDeadlineV2(
  deadlineAt: number | string | null | undefined,
  deadlinePrecision: number | null | undefined,
  timezoneSource: number | null | undefined,
): string {
  if (deadlineAt == null || deadlineAt === "") return "";
  const ms = toUnixMs(deadlineAt);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const withTime = Number(deadlinePrecision) !== 1;
  const zone = Number(timezoneSource) === 3 ? "UTC" : NOTICE_DISPLAY_TIME_ZONE;
  return formatInTimeZone(ms, zone, withTime);
}

/** 采购方式（1..12）→ 旧标准类型码；13/0 不在表内（不是一种方式） */
const PROCUREMENT_TYPE_CODES: Record<number, string> = {
  1: "ITB", 2: "RESTRICTED", 3: "RFQ", 4: "RFP", 5: "RFI", 6: "EOI",
  7: "PQ", 8: "COMPETITIVE", 9: "DIRECT_CONTRACTING", 10: "FRAMEWORK",
  11: "AUCTION", 12: "DESIGN_CONTEST",
};

/**
 * 新枚举 → 旧标准类型码（SEO 页 / 旧展示组件用）。
 *
 * 必须「阶段优先」：结果、合同、变更、资格预审、预告这五类公告的旧码本来就占在类型位上，
 * 只看 procurement_type 会把它们压成 OTHER（实测 AWARD 19,486 + CONTRACT_NOTICE 11,079 全变「其他」）。
 * 联合推导后与旧码的差异从 40,850 行降到 5,761 行（只剩 THRESHOLD/PMC 等长尾）。
 *
 * procurement_type=13（其他）落到 category 细分（货物/工程/服务），否则 OTHER。
 */
export function noticeTypeCodeFromNumbers(
  noticeKind: number | null | undefined,
  procurementType: number | null | undefined,
  procurementCategory: number | null | undefined,
): string {
  const k = Number(noticeKind) || 0;
  if (k === 5) return "AWARD";
  if (k === 6) return "CONTRACT_NOTICE";
  if (k === 4) return "AMENDMENT";
  if (k === 3) return "PQ";
  if (k === 1) return "PIN";
  const code = PROCUREMENT_TYPE_CODES[Number(procurementType) || 0];
  if (code) return code;
  const c = Number(procurementCategory) || 0;
  if (c === 1) return "SUPPLIES";
  if (c === 2) return "WORKS";
  if (c === 3) return "SERVICES";
  return "OTHER";
}

/** deadline_state 数字枚举 → 旧字符串（0=未知 1=可信 2=占位 3=疑似笔误） */
export const NOTICE_DEADLINE_STATE_LABELS = ["unknown", "known", "placeholder", "typo_suspect"] as const;

/** deadline_type 数字枚举 → 旧字符串（5=报名截止 6=框架到期，2026-12-03 回填） */
export const NOTICE_DEADLINE_TYPE_LABELS = [
  "unknown", "bid", "award", "info", "site_visit", "registration", "framework_end",
] as const;

/** timezone_source 数字枚举 → 旧字符串（0=无令牌/未知） */
export const NOTICE_TIMEZONE_SOURCE_LABELS = [null, "explicit", "date", "assumed_utc"] as const;

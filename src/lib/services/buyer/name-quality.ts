/**
 * 买家名质量判定：识别「不是机构名」的噪声写法
 *
 * @module lib/services/buyer/name-quality
 * @description 2026-12-05（P2）：实测未归一写法里大量是地址碎片/办公室代号/页面错误
 *              （`Det`、`Ho`、`Ncr`、`Office`、`3rd Floor Tower G...`、`Error 500...`）。
 *              这类名字不该进人工判读队列，更不该被自动译名或自动建成实体。
 *
 *              判定只收「确定性噪声」，拿不准的一律放行（宁漏不误杀）：
 *              - 无字母 / 纯标点 / 纯数字；
 *              - 页面错误、URL、邮箱、占位词；
 *              - 强地址词（floor/tower/plot/sector/block/pincode）+ 数字；
 *              - 门牌开头 + 逗号或地址词（`10110009-heep, Haridwar`），放过 `3M Company`；
 *              - 单个通用词/办公室代号（显式清单，不做「≤3 字母一律丢」——ILO/WHO 是真机构）。
 *
 *              与 `candidates.ts` 的 SQL 过滤互为镜像：那里过滤登记，这里给
 *              ingest/自动译名/建实体前的统一判定。
 */

/** 页面错误 / URL / 邮箱 / 占位词 */
const JUNK_PATTERNS: RegExp[] = [
  /^error[\s:]*\d{3}/i,
  /^(https?:\/\/|www\.)/i,
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  /^(n\/?a|null|unknown|tbd|none|nil|na)$/i,
];

/** 强地址词：只有和数字同时出现才判噪声（"District Hospital" 这类机构名不算） */
const ADDRESS_WORD_RE = /(floor|tower|plot|sector|block|pincode|p\.?o\.?\s*box)[\s\-]*[a-z]?[\s\-]*\d/i;

/** 以门牌/楼层/地块开头（如 `3rd Floor ...`、`4 A Gokhale Marg ...`、`10110009-heep, ...`） */
const LEADING_ADDRESS_RE =
  /^\s*\d+(?:st|nd|rd|th)?\s*(?:floor|tower|plot|sector|block|marg|nagar|road|street)\b/i;

/** 单个通用词/办公室代号（没有机构专名） */
const JUNK_TOKENS = new Set([
  "OFFICE", "DEPARTMENT", "PROCUREMENT", "TENDER", "TENDERS", "CONTRACT", "CONTRACTS",
  "SUPPLY", "SUPPLIES", "PURCHASE", "PURCHASING", "ADMIN", "ADMINISTRATION", "HR",
  "IT", "ICT", "FINANCE", "ACCOUNTS", "STORES", "STORE", "WAREHOUSE", "UNIT", "SECTION",
  "DIVISION", "BRANCH", "HEADQUARTERS", "HQ", "COMMITTEE", "BOARD", "AUTHORITY", "AGENCY",
  "DET", "HO", "NCR", "CG", "UP", "NA", "NIL",
]);

/** 是否「不是机构名」的噪声写法 */
export function isLikelyNonOrgName(raw: unknown): boolean {
  const s = String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!s) return true;
  // 无字母（纯数字/纯标点）
  // eslint-disable-next-line no-misleading-character-class -- 按 Unicode 文字区段判定“有字母”，与 normalize.ts 同口径
  if (!/[A-Za-z\u00c0-\u024f\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f\u3040-\u30ff\u31f0-\u31ff\uac00-\ud7af\u4e00-\u9fff]/.test(s)) return true;
  for (const re of JUNK_PATTERNS) if (re.test(s)) return true;

  const tokens = s.split(" ").filter(Boolean);
  if (tokens.length === 1 && JUNK_TOKENS.has(tokens[0]!.toUpperCase())) return true;
  // 强地址词 + 数字（`3rd Floor ...`、`Plot 12 ...`、`Sector 32 ...`）
  if (/\d/.test(s) && ADDRESS_WORD_RE.test(s)) return true;
  // 门牌/序号开头 + 地址词（`3rd Floor ...`、`Plot 12 ...`），放过 `3M Company` 这类真名
  if (LEADING_ADDRESS_RE.test(s)) return true;
  return false;
}

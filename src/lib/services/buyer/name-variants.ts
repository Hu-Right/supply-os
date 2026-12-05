/**
 * 机构路径 → 候选键（层级路径归一）
 *
 * @module lib/services/buyer/name-variants
 * @description 2026-11-27：ES/US 等源把「机构在政府层级里的位置」拼成一串当买家名
 *              （`ENTIDADES LOCALES>Andalucía>Almería>Ayuntamientos>Almería`），
 *              整串既不是机构名、也不会被登记进 buyer_alias，于是永远匹配不上实体，
 *              页面只能回退显示原文（实测未匹配 9,100 条）。
 *
 *              本模块只做一件事：给原始名产出**候选匹配键序列**（整串 → 末段 → 上一段…），
 *              由 `entity-index.resolveBuyerEntity` 依次尝试。规则刻意保守：
 *              - 只跳过**明确的层级词**（`AYUNTAMIENTOS`、`DEPT OF DEFENSE` 这类整段就是层级名的），
 *                「Ayuntamiento de Almería」「Defense Logistics Agency」这种带专名的段一律保留；
 *              - 最多再取 3 个末段候选，避免长路径在尾部拼出错误归属；
 *              - 不在这里做任何归一化改写：键仍是 `normalizeBuyerKey` 的输出，唯一口径不变。
 *
 *              注意与 `organization` 列的 `A||B||C` 区别：那边既有代码取**首段**当买家名，
 *              这里取末段作为候选，两者不冲突——都只是候选键，命中与否仍由 buyer_alias 决定。
 */
import { normalizeBuyerKey } from "./normalize";

/** 路径分隔符：`>`（含全角）、`»`、`||`；不切单个 `|` 与 `/`，避免误伤机构名本身 */
const PATH_SEP = /\s*(?:[>＞»]+|\|\|)\s*/;

/** 整段就是层级名（没有专名信息）的分隔段；只收实测出现过的，宁少勿多 */
const HIERARCHY_SEGMENTS = new Set([
  "ENTIDADES LOCALES",
  "ENTITATS",
  "ENTITATS DE L'ADMINISTRACIO LOCAL",
  "AYUNTAMIENTOS",
  "COMUNIDADES AUTONOMAS",
  "COMUNITATS AUTONOMES",
  "OTRAS ENTIDADES DEL SECTOR PUBLICO",
  "ADMINISTRACION GENERAL DEL ESTADO",
  "DEPARTAMENTS",
  "DEPARTAMENTS I SECTOR PUBLIC DE LA GENERALITAT DE CATALUNYA",
  "SECTOR PUBLIC",
  "SECTOR PUBLICO",
  "DEPT OF DEFENSE",
  "DEPARTMENT OF DEFENSE",
  "DEPARTMENT OF THE ARMY",
  "DEPARTMENT OF THE NAVY",
  "DEPARTMENT OF THE AIR FORCE",
]);

/** 末段候选的最多条数（不含整串本身） */
const MAX_TAIL_KEYS = 3;

/** 按路径分隔符拆段（保留顺序、去掉空白段） */
export function orgPathSegments(raw: unknown): string[] {
  const s = String(raw ?? "").normalize("NFKC").trim();
  if (!s) return [];
  return s
    .split(PATH_SEP)
    .map((seg) => seg.trim())
    .filter(Boolean);
}

/** 该段是否只是层级名（没有机构专名） */
export function isHierarchySegment(segment: unknown): boolean {
  const key = normalizeBuyerKey(segment);
  if (!key) return true;
  return HIERARCHY_SEGMENTS.has(key);
}

/**
 * 原始机构名 → 候选匹配键（有序：整串优先，其次末段向上回溯）。
 *
 * 单段名（普通机构名）返回长度 1 的数组，行为与改造前完全一致；
 * 路径名返回整串 + 最多 3 个末段（跳过层级段、跳过 <3 字符的碎片）。
 */
export function buyerNameKeys(raw: unknown): string[] {
  const full = normalizeBuyerKey(raw);
  if (!full) return [];

  const segments = orgPathSegments(raw);
  if (segments.length <= 1) return [full];

  const keys = [full];
  for (let i = segments.length - 1; i >= 0 && keys.length <= MAX_TAIL_KEYS; i -= 1) {
    const seg = segments[i];
    if (isHierarchySegment(seg)) continue;
    const key = normalizeBuyerKey(seg);
    if (key.length < 3 || keys.includes(key)) continue;
    keys.push(key);
  }
  return keys;
}

// ── 宽松变体（P1，2026-12-05）──────────────────────────────────────────────
//
// 精确匹配之外再给一层「去注释/去标点/去法律形式」的宽松键，解决同一机构
// `Ministry of Health (MoH)` / `Ministry of Health, Ghana` / `Ministry of Health Ltd`
// 这类写法差异。宽松键**只做确定性的格式清理**，不做词序重排、不做缩写展开、
// 不做语种识别——语义等价仍由 buyer_alias 人工登记，这里宁多漏不误合。
//
// 宽松键必须配合「唯一性」使用：命中多个实体时一律放弃（见 entity-index）。

/** 尾部法律形式词（只从末尾剥离，避免误伤名字中间的词） */
const LEGAL_FORM_TOKENS = new Set([
  "LTD", "LIMITED", "INC", "INCORPORATED", "LLC", "LLP", "GMBH", "SA", "S.A", "BV", "NV",
  "PLC", "CORP", "CORPORATION", "COMPANY", "CO", "PTY", "AG", "OY", "SPA", "S.P.A", "SRL",
  "SDN", "BHD", "JSC", "PJSC", "OJSC", "CJSC", "KFT", "ZRT", "DOO", "OOO", "PAO", "AO",
  "SARL", "SAS", "SASU", "AB", "AS", "ASA", "APS", "KK", "KG", "OHG", "EG", "SRO",
  "ZOO", "PT", "TBK", "CV", "UD", "PD", "PERSERO", "LTDA", "EIRL", "SAC", "SAB",
]);

/** 宽松键最短长度：太短的名字（含去标点后）不做宽松匹配，避免 "MINISTRY" 之类的误合 */
const MIN_LOOSE_KEY_LENGTH = 8;

/** 去中英文括号注释（含嵌套，迭代到稳定） */
function stripBrackets(s: string): string {
  let out = s;
  for (let i = 0; i < 4; i += 1) {
    const next = out.replace(/[（(][^（）()]*[）)]/g, " ");
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * 原始机构名 → 宽松候选键（有序，均不等于精确键）。
 *
 * 产物不含整串精确键（由 buyerNameKeys 负责），只返回「清理后的变体」：
 *   ① 去括号注释；② 去标点（变空格）；③ 去尾部法律形式词；④ 去开头 THE。
 * 任一环节结果与精确键相同或过短则丢弃。
 */
export function buyerLooseKeys(raw: unknown): string[] {
  const base = normalizeBuyerKey(raw);
  if (!base) return [];

  const out: string[] = [];
  const push = (value: string): void => {
    const key = value.replace(/\s+/g, " ").trim();
    if (key.length < MIN_LOOSE_KEY_LENGTH || key === base || out.includes(key)) return;
    out.push(key);
  };

  const noBrackets = stripBrackets(base);
  push(noBrackets);

  const noPunct = noBrackets.replace(/[.,;:'"’“”`·\-—–_/\\&+*]/g, " ").replace(/\s+/g, " ").trim();
  push(noPunct);

  const tokens = noPunct.split(" ").filter(Boolean);
  let changed = true;
  while (changed && tokens.length > 1) {
    changed = false;
    while (tokens.length > 1 && LEGAL_FORM_TOKENS.has(tokens[tokens.length - 1] ?? "")) {
      tokens.pop();
      changed = true;
    }
    if (tokens.length > 1 && tokens[0] === "THE") {
      tokens.shift();
      changed = true;
    }
  }
  push(tokens.join(" "));

  return out;
}

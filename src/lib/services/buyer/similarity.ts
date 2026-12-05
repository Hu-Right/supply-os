/**
 * 机构名相似度（P2 判重的候选召回层）
 *
 * @module lib/services/buyer/similarity
 * @description 判重不能把 14 万未归一写法逐个丢给 LLM——先用确定性的 token 相似度
 *              召回「同国 + 名字高度重叠」的少量候选，再交给 LLM 判定是否同一机构。
 *
 *              规则刻意保守：
 *              - 去掉法律形式词与通用虚词（OF/THE/AND/DE…），它们不携带机构身份；
 *              - 交集至少 2 个 token 才进入候选（单个词重合太容易误召回）；
 *              - 用「包含度 + Jaccard」双指标，缩写/后缀差异仍能召回。
 */

/** 不携带机构身份的虚词与法律形式词 */
const STOP_TOKENS = new Set([
  "OF", "THE", "AND", "FOR", "FOR", "WITH", "DE", "LA", "DEL", "EL", "LOS", "LAS", "Y",
  "ET", "DU", "DES", "AU", "AUX", "DA", "DO", "DAS", "DOS", "E", "DI", "VAN", "DEN",
  "COMPANY", "CO", "LTD", "LIMITED", "INC", "INCORPORATED", "LLC", "LLP", "GMBH",
  "SA", "S.A", "BHD", "SDN", "PTY", "PT", "PLC", "CORP", "CORPORATION", "JSC", "PJSC",
  "OJSC", "CJSC", "OOO", "PAO", "AO", "AB", "AS", "ASA", "OY", "SPA", "S.P.A", "SRL",
  "NV", "BV", "AG", "KG", "SRO", "KFT", "ZRT", "DOO", "LTDA", "SAC", "SARL", "SAS",
]);

/** 非身份字符（保留字母/数字与各 Unicode 文字区段，其余压成空格） */
// eslint-disable-next-line no-misleading-character-class -- 按文字区段整体保留非拉丁机构名，与 normalize.ts 同口径
const NON_IDENTITY_CHARS = /[^0-9A-Z\u00c0-\u024f\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f\u3040-\u30ff\u31f0-\u31ff\uac00-\ud7af\u4e00-\u9fff]+/g;

/** 名字 → 身份 token（大写、去标点、去虚词/法律形式、长度 >= 2） */
export function buyerNameTokens(raw: unknown): string[] {
  const s = String(raw ?? "")
    .normalize("NFKC")
    .toUpperCase()
    .replace(NON_IDENTITY_CHARS, " ");
  return [...new Set(s.split(" ").map((t) => t.trim()).filter((t) => t.length >= 2 && !STOP_TOKENS.has(t)))];
}

export interface SimilarityScore {
  /** 交集 token 数 */
  shared: number;
  /** 交集 / 较小集合大小（缩写、括号、后缀差异下仍高） */
  containment: number;
  /** 交集 / 并集（整体相似度） */
  jaccard: number;
}

export function scoreBuyerNames(a: string[], b: string[]): SimilarityScore {
  if (a.length === 0 || b.length === 0) return { shared: 0, containment: 0, jaccard: 0 };
  const setB = new Set(b);
  let shared = 0;
  for (const t of a) if (setB.has(t)) shared += 1;
  return {
    shared,
    containment: shared / Math.min(a.length, b.length),
    jaccard: shared / (a.length + b.length - shared),
  };
}

/** 是否值得进入 LLM 判重的候选（确定性门槛） */
export function isPlausibleDedupeCandidate(score: SimilarityScore): boolean {
  return score.shared >= 2 && (score.containment >= 0.6 || score.jaccard >= 0.45);
}

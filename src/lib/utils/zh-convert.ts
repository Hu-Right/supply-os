/**
 * 繁 → 简（OpenCC t2s）——只服务于派生中文列（`title_zh` / `content_zh`），原文列不动。
 *
 * @module lib/utils/zh-convert
 * @description 语言检测把 CJK 统一判为 `zh`，繁体原文会被当成「已是中文」跳过翻译，
 *              导致 `title_zh` 里混入繁体、中文界面繁简不一。这里做确定性繁转简：
 *              - 对简体输入幂等，可直接全量跑；
 *              - 含假名 / 谚文的文本不处理，避免把日文汉字、韩文汉字的字形改掉。
 */

import { Converter } from "opencc-js";

const t2s = Converter({ from: "t", to: "cn" });

// 只认假名/谚文字母：不含「・」（U+30FB）这类中日文都会用的标点
const KANA_OR_HANGUL = /[\u3041-\u3096\u30a1-\u30fa\uac00-\ud7af]/;
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff]/;

/** 纯汉字（含简体/繁体），且不含假名/谚文 —— 只有这种文本才做繁转简 */
export function isConvertibleChinese(text: string): boolean {
  return HAN.test(text) && !KANA_OR_HANGUL.test(text);
}

export function toSimplified(text: string): string;
export function toSimplified(text: string | null | undefined): string | null;
export function toSimplified(text: string | null | undefined): string | null {
  if (text == null) return null;
  if (!text || !isConvertibleChinese(text)) return text;
  return t2s(text);
}

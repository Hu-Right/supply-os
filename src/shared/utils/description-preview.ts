/**
 * 公告正文「免费试读」截断
 *
 * @module shared/utils/description-preview
 * @description 2026-12-21 用户口径：免费用户的采购说明只展示一部分，
 *              短文本按 50% 展示、长文本最多展示 500 字。
 *              这里是纯函数，服务端与展示层共用同一套口径。
 */

/** 免费试读比例：短文本（50% 未触及上限时）显示 50% */
export const DESCRIPTION_PREVIEW_RATIO = 0.5;
/** 免费试读字数上限：长文本最多显示 500 字 */
export const DESCRIPTION_PREVIEW_MAX_CHARS = 500;

export interface DescriptionPreviewSegment {
  /** 截断后的展示文本（不含末尾省略号，前端自行渲染"..."） */
  text: string;
  /** 是否确实发生了截断（原文为空或极短且完整展示时为 false） */
  truncated: boolean;
}

/** 句末/停顿标点：优先在语意边界收口，避免截出半句话 */
const SENTENCE_BOUNDARY = new Set(["。", "！", "？", "!", "?", "；", ";", "\n"]);
const SOFT_BOUNDARY = new Set(["，", ",", "、", "：", ":", " "]);

/**
 * 按字符（而非 UTF-16 code unit）截断，避免 emoji / 代理对截半。
 * 展示长度 = min(总字数 × 50%, 500)；截断点优先落在标点，其次空白，最后硬切。
 */
export function buildDescriptionPreview(
  raw: string | null | undefined,
  options: { ratio?: number; maxChars?: number } = {}
): DescriptionPreviewSegment | null {
  const source = String(raw ?? "").trim();
  if (!source) return null;

  const ratio = options.ratio ?? DESCRIPTION_PREVIEW_RATIO;
  const maxChars = options.maxChars ?? DESCRIPTION_PREVIEW_MAX_CHARS;
  const chars = Array.from(source);
  const total = chars.length;
  const limit = Math.min(total, Math.max(1, Math.min(Math.ceil(total * ratio), maxChars)));
  if (limit >= total) return { text: source, truncated: false };

  // 从上限往前找一个语意边界；只在截断点附近的一段范围内找，避免过度缩短
  const windowStart = Math.max(0, Math.floor(limit * 0.6));
  let cut = limit;
  for (let i = limit - 1; i >= windowStart; i--) {
    if (SENTENCE_BOUNDARY.has(chars[i])) {
      cut = i + 1;
      break;
    }
  }
  if (cut === limit) {
    for (let i = limit - 1; i >= windowStart; i--) {
      if (SOFT_BOUNDARY.has(chars[i])) {
        cut = i + 1;
        break;
      }
    }
  }
  return { text: chars.slice(0, cut).join("").trimEnd(), truncated: true };
}

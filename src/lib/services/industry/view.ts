/**
 * 行业标签视图（API 出网前的显式映射）
 *
 * @module lib/services/industry/view
 * @description loadIndustryTag 返回的对象直接透出会触发 API 字段命名门禁
 *              （WRAPPED-VALUE：静态面看不到返回值内部的键）。这里显式列字段并
 *              转成 camelCase DTO，既是契约，也让门禁可静态校验。
 */
import type { IndustryTag } from "./infer";

/** IndustryTag → 出网 DTO（形状已 camelCase，逐字段显式声明） */
export interface IndustryTagView {
  code: string;
  nameZh: string;
  nameEn: string;
  level: string;
  path: string[];
  pathEn: string[];
}

export function industryTagViewOf(tag: IndustryTag | null): IndustryTagView | null {
  if (!tag) return null;
  return {
    code: tag.code,
    nameZh: tag.nameZh,
    nameEn: tag.nameEn,
    level: tag.level,
    path: tag.path,
    pathEn: tag.pathEn,
  };
}

/**
 * 级联树选项的本地化展示名
 * Localized label for cascade tree options
 *
 * @module shared/utils/tree-option-label
 * @description 品目树 / 行业树共用：`key` 是提交与筛选唯一的稳定键（UGT 码 / 行业码），
 *              `nameZh` / `nameEn` 只用于展示。中文环境优先中文名，其余语言优先英文名，
 *              缺主语言时回退另一语言，再缺回退节点码——任何情况下不返回空串。
 *
 *              2026-11-30：发布向导的采购品类下拉曾硬编码 `nameZh`，英文环境也显示中文；
 *              本函数把「搜索页 / 供应商页 / 发布页」三份实现收口成一份。
 */

export interface TreeOptionLike {
  key: string;
  nameZh?: string | null;
  nameEn?: string | null;
}

/**
 * 取树选项在当前语言下的展示名。
 * @param option 树选项（key 必填，双语文案允许空）
 * @param locale 当前语言（"zh" 走中文，其余走英文）
 */
export function treeOptionLabel(option: TreeOptionLike, locale: string): string {
  const primary = (locale === "zh" ? option.nameZh : option.nameEn)?.trim();
  const fallback = (locale === "zh" ? option.nameEn : option.nameZh)?.trim();
  return primary || fallback || option.key;
}

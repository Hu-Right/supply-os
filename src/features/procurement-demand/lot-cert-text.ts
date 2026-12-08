/**
 * 标包资质：结构化 ↔ 可读文本
 *
 * @module features/procurement-demand/lot-cert-text
 * @description 标包资质以 `CertRequirement[]` 为事实源；旧文本列/Excel「资质要求」
 *              仍作为兼容输入，写入时同步一份可读摘要，读取时 JSON 优先。
 */
import type { CertRequirement } from "@/shared/constants/procurement-cert-requirements";

/** 结构化要求 → 可读摘要（用于旧文本列、预览、Excel 导出的文本） */
export function certRequirementsText(list: CertRequirement[] | null | undefined): string {
  return (list ?? [])
    .map((r) => {
      const name = String(r.name ?? "").trim();
      return name ? `${name}${r.mandatory ? "（强制）" : "（加分）"}` : "";
    })
    .filter(Boolean)
    .join("；");
}

/** 旧文本/Excel 单元格 → 自定义结构化要求；只按分号/换行拆分，避免把一句话拆碎 */
export function certRequirementsFromText(text: string | null | undefined): CertRequirement[] {
  const raw = String(text ?? "").trim();
  if (!raw) return [];
  return raw
    .split(/[；;\n]+/)
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ code: "", name, custom: true, mandatory: true }));
}

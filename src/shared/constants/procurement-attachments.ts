/**
 * 采购需求附件类型约定（前端、文档生成与提交校验共用）。
 */

/** 平台生成并随提交版本冻结的采购文件 */
export const GENERATED_PROCUREMENT_FILE_KIND = "generated_procurement_file";
/** 平台生成并随提交版本冻结的投标文件格式/声明模板 */
export const GENERATED_BID_FORMAT_KIND = "generated_bid_format";

export const GENERATED_PROCUREMENT_KINDS = [
  GENERATED_PROCUREMENT_FILE_KIND,
  GENERATED_BID_FORMAT_KIND,
] as const;

export function isGeneratedProcurementKind(kind: string): boolean {
  return (GENERATED_PROCUREMENT_KINDS as readonly string[]).includes(kind);
}

/** 采购文件/需求说明书、技术规格书均可作为项目专属采购文件 */
export const REQUIREMENT_ATTACHMENT_KINDS = ["requirement", "tech_doc"] as const;

export function isRequirementAttachmentKind(kind: string): boolean {
  return (REQUIREMENT_ATTACHMENT_KINDS as readonly string[]).includes(kind);
}

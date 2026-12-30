/**
 * RFQ 发布向导的模型层（纯数据，无 React）
 *
 * @module features/procurement-demand/wizard-model
 * @description 表单状态与选项常量。采购明细、标包、供应商资格等详细要求
 *              不在发布表单里填写，统一由采购文件附件承载。
 */
/** 国家行业代理发布板块：国家/地区由此预填 */
export interface WizardBoardContext {
  id: string;
  name: string;
  countryCode: string;
  countryName: string;
  industryCode?: string;
}

export interface FormState {
  titleZh: string;
  background: string;
  otherNotes: string;
  purpose: string;
  internalProjectNo: string;
  objectTypes: string[];
  /** 采购方式（P0 仅 rfq 开放；服务端按 PROCUREMENT_METHOD_AVAILABLE 校验） */
  method: string;
  usageEnv: string;
  categoryL1: string;
  categoryL2: string;
  categoryL3: string;
  budgetAmount: string;
  budgetCurrency: string;
  maxPriceAmount: string;
  budgetPublic: boolean;
  deliveryCountry: string;
  supplierType: string;
  quoteDeadlineDate: string;
  complianceFlags: string[];
  complianceNote: string;
  authorizePublish: boolean;
  contactDisclosure: string;
  fundingSource: string;
}

export const DEFAULT_FORM: FormState = {
  titleZh: "",
  background: "",
  otherNotes: "",
  purpose: "real",
  internalProjectNo: "",
  objectTypes: ["goods"],
  method: "rfq",
  usageEnv: "",
  categoryL1: "",
  categoryL2: "",
  categoryL3: "",
  budgetAmount: "",
  budgetCurrency: "CNY",
  maxPriceAmount: "",
  budgetPublic: false,
  deliveryCountry: "",
  supplierType: "any",
  quoteDeadlineDate: "",
  complianceFlags: [],
  complianceNote: "",
  authorizePublish: true,
  contactDisclosure: "org_only",
  fundingSource: "",
};

export const PURPOSE_OPTIONS = ["real", "budgeting", "research", "future_plan"];
/** RFQ v0.1 只适用货物和标准服务；工程/解决方案不进入向导选项 */
export const OBJECT_OPTIONS = ["goods", "service"];
/** 采购方式选项（P0 仅 rfq 可选，其余禁用展示；可用集 = PROCUREMENT_METHOD_AVAILABLE） */
export const METHOD_OPTIONS = ["rfq", "itb", "rfp", "eoi", "lta"] as const;
export const COMPLIANCE_OPTIONS = ["export_control", "dangerous", "medical", "dual_use", "other"];
export const CONTACT_DISCLOSURE = ["none", "org_only", "budget_all"];
export const ATTACHMENT_KINDS = ["purchase_list", "requirement", "tech_doc", "drawing", "bom", "sample", "other"];
/** 待上传附件：类型在“添加文件”时确定，之后切换下拉框不会改动已添加文件 */
export interface PendingAttachmentFile {
  file: File;
  kind: string;
}

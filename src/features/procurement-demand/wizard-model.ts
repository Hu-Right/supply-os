import type { GuaranteeRequirement } from "@/shared/constants/guarantees";
import type { CertRequirement } from "@/shared/constants/procurement-cert-requirements";

/** 国家行业代理复用主站向导时的板块上下文（国家/地区由代理板块预填并锁定） */
export interface AgentBoardContext {
  id: string;
  name: string;
  countryCode: string;
  countryName: string;
  industryCode?: string;
}
/**
 * RFQ 发布向导的模型层（纯数据，无 React）
 *
 * @module features/procurement-demand/wizard-model
 * @description 从 ProcurementWizard.tsx 拆出：表单状态、品目行、默认值、选项常量。
 *              组件只负责交互与步骤渲染。
 */
export interface FormState {
  titleZh: string;
  titleEn: string;
  background: string;
  purpose: string;
  internalProjectNo: string;
  objectTypes: string[];
  /** 采购方式（P0 仅 rfq 开放；服务端按 PROCUREMENT_METHOD_AVAILABLE 校验） */
  method: string;
  usageEnv: string;
  certRequirements: CertRequirement[];
  categoryL1: string;
  categoryL2: string;
  categoryL3: string;
  budgetAmount: string;
  budgetCurrency: string;
  budgetPublic: boolean;
  deliveryCountry: string;
  deliveryCity: string;
  deliveryAddress: string;
  deadlineDate: string;
  installNeeds: string[];
  incoterm: string;
  incotermPlace: string;
  incotermVersion: string;
  paymentTerms: string;
  guarantees: GuaranteeRequirement[];
  batchDelivery: boolean;
  batchNote: string;
  logisticsNote: string;
  supplierType: string;
  supplierQuals: string;
  supplierConfirmDate: string;
  contractDate: string;
  quoteDeadlineDate: string;
  complianceFlags: string[];
  complianceNote: string;
  authorizePublish: boolean;
  contactDisclosure: string;
  /** 是否允许供应商只投部分标包 */
  allowPartialBid: boolean;
  /** 同一供应商最多中标包数；空=不限 */
  maxAwardLots: string;
  fundingSource: string;
  contractingMode: string;
  qtyTolerance: string;
}

export const DEFAULT_FORM: FormState = {
  titleZh: "",
  titleEn: "",
  background: "",
  purpose: "real",
  internalProjectNo: "",
  objectTypes: ["goods"],
  method: "rfq",
  usageEnv: "",
  certRequirements: [],
  categoryL1: "",
  categoryL2: "",
  categoryL3: "",
  budgetAmount: "",
  budgetCurrency: "CNY",
  budgetPublic: false,
  deliveryCountry: "",
  deliveryCity: "",
  deliveryAddress: "",
  deadlineDate: "",
  installNeeds: [],
  incoterm: "",
  incotermPlace: "",
  incotermVersion: "2020",
  paymentTerms: "",
  guarantees: [],
  batchDelivery: false,
  batchNote: "",
  logisticsNote: "",
  supplierType: "any",
  supplierQuals: "",
  supplierConfirmDate: "",
  contractDate: "",
  quoteDeadlineDate: "",
  complianceFlags: [],
  complianceNote: "",
  authorizePublish: true,
  contactDisclosure: "org_only",
  allowPartialBid: true,
  maxAwardLots: "",
  fundingSource: "",
  contractingMode: "",
  qtyTolerance: "",
};

export const PURPOSE_OPTIONS = ["real", "budgeting", "research", "future_plan"];
export const OBJECT_OPTIONS = ["goods", "engineering", "service", "solution"];
/** 采购方式选项（P0 仅 rfq 可选，其余禁用展示；可用集 = PROCUREMENT_METHOD_AVAILABLE） */
export const METHOD_OPTIONS = ["rfq", "itb", "rfp", "eoi", "lta"] as const;
export const COMPLIANCE_OPTIONS = ["export_control", "dangerous", "medical", "dual_use", "other"];
export const INSTALL_NEEDS = ["installation", "commissioning", "training"];
export const CONTACT_DISCLOSURE = ["none", "org_only", "budget_all"];
export const ATTACHMENT_KINDS = ["requirement", "tech_doc", "drawing", "bom", "sample", "other"];

/** 付款方式快捷预设：点一下填入，仍可在文本框里改比例/账期 */
export const PAYMENT_PRESET_KEYS = [
  "pc_pay_100",
  "pc_pay_30_70",
  "pc_pay_50_50",
  "pc_pay_delivery",
  "pc_pay_net30",
  "pc_pay_net60",
  "pc_pay_lc",
  "pc_pay_milestone",
] as const;

export interface ItemRow {
  lotNo: string;
  nameZh: string;
  spec: string;
  quantity: string;
  qtyUnit: string;
  alternativesAllowed: boolean;
}

/** 标包级扩展信息：名称/范围 + 资质/交付/评标（项目级字段作为缺省） */
export interface LotMeta {
  title: string;
  scopeNote: string;
  qualificationRequirements: string;
  qualificationRequirementsJson: CertRequirement[];
  technicalRequirements: string;
  acceptanceMethod: string;
  warrantyTerms: string;
  deliveryDays: string;
  deliveryNote: string;
  awardMethod: string;
  awardNote: string;
}

export const EMPTY_LOT_META: LotMeta = {
  title: "",
  scopeNote: "",
  qualificationRequirements: "",
  qualificationRequirementsJson: [],
  technicalRequirements: "",
  acceptanceMethod: "",
  warrantyTerms: "",
  deliveryDays: "",
  deliveryNote: "",
  awardMethod: "",
  awardNote: "",
};

export const EMPTY_ITEM: ItemRow = { lotNo: "", nameZh: "", spec: "", quantity: "", qtyUnit: "件", alternativesAllowed: true };

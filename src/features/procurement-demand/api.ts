/**
 * 采购需求发布域 API 客户端
 * @module features/procurement-demand/api
 */
import { api } from "@/core/http";
import type { CertRequirement } from "@/shared/constants/procurement-cert-requirements";

export interface BuyerInfo {
  id: number;
  buyerNo: string;
  orgName: string;
  buyerRole: string;
  country: string;
  countryCode: string;
  regNo: string;
  /** 注册标识类型：uscc / hk_br / hk_cr / overseas_reg / tax_id / other */
  regNoType: string;
  taxNo: string;
  website: string;
  officialEmail: string;
  officialPhone: string;
  externalRules: string;
  licenseFileUrl: string | null;
  agentAuthFileUrl: string | null;
  authContactName: string;
  authContactPhone: string;
  authContactEmail: string;
  status: string;
  /** 最后一次进入待核验队列的时间（unix 秒）；pending 重复保存不刷新 */
  submittedAt: number | null;
  verifiedAt: number | null;
  verifyNote: string;
}

export interface ProjectSummary {
  id: number;
  reference: string;
  versionNo: number;
  status: string;
  /** closed 细分原因：cancelled / withdrawn / expired（发布页关闭态展示用） */
  closeReason?: string;
  /** 重复需求已关联到的已有需求 id；未关联为 null */
  duplicateOfProjectId?: number | null;
  titleZh: string;
  titleEn: string;
  purpose: string;
  objectTypes: string[];
  /** 采购方式：rfq/itb/rfp/eoi/lta（P0 仅 rfq 开放） */
  method: string;
  primaryUgtCode: string;
  budgetAmount: number | null;
  budgetCurrency: string | null;
  maxPriceAmount: number | null;
  deliveryCountry: string;
  deliveryCountryCode: string;
  deliveryCity: string;
  quoteDeadlineAt: number | null;
  publishedAt: number | null;
  createdAt: number | null;
  requirementVerify?: string;
  fundVerify?: string;
  buyerStatus?: string;
}

export interface ProjectQuestion {
  id: number;
  question: string;
  status: "pending" | "answered";
  answer: string | null;
  askedAt: number;
  answeredAt: number | null;
  mine: boolean;
  nonSubstantiveAttestation: boolean;
}

export interface ProjectDetail extends ProjectSummary {
  background: string;
  otherNotes: string;
  qaDeadlineAt: number | null;
  internalProjectNo: string;
  usageEnv: string;
  certRequirements: CertRequirement[];
  incotermVersion: string;
  batchDelivery: boolean;
  batchNote: string;
  fundingSource: string;
  contractingMode: string;
  qtyTolerance: string;
  deliveryAddress: string;
  deadlineDate: string;
  installNeeds: string[];
  logisticsNote: string;
  incoterm: string;
  incotermPlace: string;
  paymentTerms: string;
  guarantees: string[];
  guaranteeConfig: import("@/shared/constants/guarantees").GuaranteeRequirement[];
  supplierType: string;
  supplierQuals: string;
  supplierConfirmDate: string;
  contractDate: string;
  allowPartialBid: boolean;
  maxAwardLots: number | null;
  contactDisclosure: string;
  compliance: Record<string, unknown> | null;
  buyerOrgName: string;
  buyerStatus: string;
  requirementVerify: string;
  fundVerify: string;
  submittedAt: number | null;
  authorization: {
    status: "none" | "pending" | "verified" | "rejected";
    signerName: string | null;
    signedAt: number | null;
  };
  amendments: Array<{
    id: number;
    kind: string;
    createdAt: number;
    amendmentNo: number | null;
    noticeVersion: number | null;
    title: string;
    body: string;
    changeType: string;
    nonSubstantiveAttestation: boolean;
    reason: string | null;
    oldDeadlineAt: number | null;
    newDeadlineAt: number | null;
    contentHash: string;
  }>;
  isOwner: boolean;
  /** 已关联的重复需求（owner 可见） */
  duplicateOf?: {
    id: number;
    reference: string;
    titleZh: string;
    status: string;
  } | null;
  /** 仅 owner 返回：预算是否可公开（编辑回填用，避免用"有金额"反推） */
  budgetPublic?: boolean;
  itemCount?: number;
  lots: Array<{
    id: number | null;
    lotNo: string;
    title: string;
    scopeNote: string;
    qualificationRequirements: string;
    qualificationRequirementsJson: import("@/shared/constants/procurement-cert-requirements").CertRequirement[];
    technicalRequirements: string;
    acceptanceMethod: string;
    warrantyTerms: string;
    deliveryDays: number | null;
    deliveryNote: string;
    awardMethod: string;
    awardNote: string;
  }>;
  items: Array<{
    id: number;
    lotId: number | null;
    lineNo: number;
    nameZh: string;
    nameEn: string;
    spec: string;
    quantity: number | null;
    qtyUnit: string;
    ugtCode: string;
    attributes: unknown;
    alternativesAllowed: boolean;
  }>;
  attachments: Array<{
    id: number;
    versionNo: number;
    kind: string;
    filename: string;
    fileUrl: string;
    fileHash: string;
    sizeBytes: number;
    uploadedAt: number | null;
    lotNo: string;
  }>;
  reviews: Array<{
    id: number;
    versionNo: number;
    stage: string;
    result: string;
    reviewer: string;
    note: string;
    createdAt: number | null;
  }>;
  questions: ProjectQuestion[];
}

export interface ItemDraft {
  lotNo?: string;
  nameZh: string;
  nameEn?: string;
  spec?: string;
  quantity?: number | string;
  qtyUnit?: string;
  ugtCode?: string;
  alternativesAllowed?: boolean;
}

export interface BuyerVerification {
  id: number;
  kind: string;
  result: string;
  reviewer: string;
  note: string;
  hasEvidence: boolean;
  createdAt: number | null;
}

export async function fetchMyBuyer(): Promise<BuyerInfo | null> {
  const r = await api<{ buyer: BuyerInfo | null }>("/api/procurement/buyer");
  return r.buyer;
}

/** 主体 + 核验留痕 + 查重/风险提示（F01） */
export async function fetchMyBuyerWithVerifications(): Promise<{
  buyer: BuyerInfo | null;
  verifications: BuyerVerification[];
  duplicates: Array<{ buyerId: number; orgName: string; matchedField: string }>;
  riskFlags: string[];
}> {
  const r = await api<{
    buyer: BuyerInfo | null;
    verifications?: BuyerVerification[];
    duplicates?: Array<{ buyerId: number; orgName: string; matchedField: string }>;
    riskFlags?: string[];
  }>("/api/procurement/buyer");
  return {
    buyer: r.buyer,
    verifications: r.verifications ?? [],
    duplicates: r.duplicates ?? [],
    riskFlags: r.riskFlags ?? [],
  };
}

export interface ImportedItem {
  lotNo: string;
  lotTitle: string;
  lotScopeNote: string;
  lotQualification: string;
  lotTechnical: string;
  lotAcceptance: string;
  lotWarranty: string;
  lotDeliveryDays: number | null;
  lotDeliveryNote: string;
  lotAwardMethod: string;
  lotAwardNote: string;
  nameZh: string;
  spec: string;
  quantity: number | null;
  qtyUnit: string;
}

/** 上传 Excel 产品清单 → 解析为明细（不落库） */
export async function parseProductListFile(file: File): Promise<{ items: ImportedItem[]; skipped: number }> {
  const fd = new FormData();
  fd.append("file", file);
  return api<{ items: ImportedItem[]; skipped: number }>("/api/procurement/items/parse", {
    method: "POST",
    body: fd,
  });
}

/** 复制历史采购单为新草稿 */
export async function copyProject(id: number): Promise<{ id: number; reference: string }> {
  return api(`/api/procurement/projects/${id}/copy`, { method: "POST", body: {} });
}

export async function saveBuyer(fields: Record<string, unknown>): Promise<{ buyerId: number; status: string }> {
  return api<{ buyerId: number; status: string }>("/api/procurement/buyer", {
    method: "PUT",
    body: fields,
  });
}

/** 我的项目列表（工作台）：status 过滤 + 服务端分页（缺省 page=1 / page_size=20） */
export async function fetchMyProjects(
  opts: { status?: string; page?: number; pageSize?: number } = {},
): Promise<{ items: ProjectSummary[]; total: number; page: number; page_size: number }> {
  const q = new URLSearchParams();
  if (opts.status) q.set("status", opts.status);
  if (opts.page) q.set("page", String(opts.page));
  if (opts.pageSize) q.set("page_size", String(opts.pageSize));
  const qs = q.toString();
  return api(`/api/procurement/projects${qs ? `?${qs}` : ""}`);
}

export async function createProject(): Promise<{ id: number; reference: string }> {
  return api("/api/procurement/projects", { method: "POST", body: {} });
}

export async function fetchProject(id: number): Promise<ProjectDetail> {
  return api(`/api/procurement/projects/${id}`);
}

/** 发布前供应商视角预览（owner-only，草稿也可预览） */
export async function fetchProjectPreview(id: number, version?: "submitted"): Promise<ProjectDetail> {
  const query = version === "submitted" ? "?version=submitted" : "";
  return api(`/api/procurement/projects/${id}/preview${query}`);
}

export async function patchProject(id: number, fields: Record<string, unknown>): Promise<{ changed: number }> {
  return api(`/api/procurement/projects/${id}`, { method: "PATCH", body: fields });
}

export async function replaceItems(
  id: number,
  lots: Array<{
    lotNo: string;
    title: string;
    scopeNote?: string;
    qualificationRequirements?: string;
    qualificationRequirementsJson?: import("@/shared/constants/procurement-cert-requirements").CertRequirement[];
    technicalRequirements?: string;
    acceptanceMethod?: string;
    warrantyTerms?: string;
    deliveryDays?: number;
    deliveryNote?: string;
    awardMethod?: string;
    awardNote?: string;
  }>,
  items: ItemDraft[],
): Promise<{ itemCount: number }> {
  return api(`/api/procurement/projects/${id}/items`, {
    method: "PUT",
    body: { lots, items },
  });
}

export async function submitProject(
  id: number,
  listConsistencyConfirmed: boolean,
): Promise<{ status: string; versionNo: number; reference: string }> {
  return api(`/api/procurement/projects/${id}/submit`, {
    method: "POST",
    body: { listConsistencyConfirmed },
  });
}

export async function withdrawProject(id: number, reason: string): Promise<{ status: string }> {
  return api(`/api/procurement/projects/${id}/withdraw`, { method: "POST", body: { reason } });
}

/** 平台复核通过后，采购方确认发布（approved → published） */
export async function confirmPublishProject(id: number): Promise<{ status: string; tenderNo?: string }> {
  return api(`/api/procurement/projects/${id}/confirm-publish`, { method: "POST", body: {} });
}

/**
 * 删除草稿 / 从我的列表移除已关闭项目。
 * 后端按状态分级：draft → 物理删除；closed → 软隐藏；其余 409（只能撤回）。
 */
export async function removeProject(id: number): Promise<{ outcome: "deleted" | "hidden" }> {
  return api(`/api/procurement/projects/${id}`, { method: "DELETE", body: {} });
}

/** 延长报价截止（rfq/eoi 市场型方式专属；deadlineAt 为 epoch 秒，只许顺延） */
export async function extendDeadline(
  id: number,
  deadlineAt: number,
  reason: string,
): Promise<{ status: string; tenderId: number; oldDeadlineAt: number; newDeadlineAt: number }> {
  return api(`/api/procurement/projects/${id}/extend-deadline`, { method: "POST", body: { deadlineAt, reason } });
}

/**
 * 发布补遗 / 文字更正。只允许不改变采购范围、供应商资格和评标办法的变更；
 * 重大变更服务端会返回 409，要求撤回后重新发布。
 */
export async function publishAddendum(
  id: number,
  input: {
    title: string;
    body: string;
    changeType: "clarification" | "correction";
    nonSubstantiveAttestation: boolean;
  },
): Promise<{ amendmentNo: number; noticeVersion: number; contentHash: string }> {
  return api(`/api/procurement/projects/${id}/addenda`, { method: "POST", body: input });
}

export async function askProjectQuestion(
  id: number,
  question: string,
): Promise<{ id: number; status: string; createdAt: number }> {
  return api(`/api/procurement/projects/${id}/questions`, { method: "POST", body: { question } });
}

export async function answerProjectQuestion(
  id: number,
  input: { answer: string; nonSubstantiveAttestation: boolean },
): Promise<{ id: number; status: string; answeredAt: number }> {
  return api(`/api/procurement/questions/${id}/answer`, { method: "POST", body: input });
}

export async function fetchAuthorization(id: number): Promise<{
  letterHash: string;
  versionNo: number;
  status: "none" | "pending" | "verified" | "rejected";
  signerName: string | null;
  signedAt: number | null;
  rejectReason: string | null;
}> {
  return api(`/api/procurement/projects/${id}/authorization`);
}

export async function fetchPlaza(opts: { categoryL1?: string; keyword?: string; page?: number } = {}): Promise<{
  items: ProjectSummary[];
  total: number;
}> {
  const q = new URLSearchParams();
  if (opts.categoryL1) q.set("category_l1", opts.categoryL1);
  if (opts.keyword) q.set("keyword", opts.keyword);
  if (opts.page) q.set("page", String(opts.page));
  return api(`/api/procurement/plaza${q.toString() ? `?${q.toString()}` : ""}`);
}

/** 认证字典项（/api/certifications，四键契约） */
export interface CertificationOption {
  id: number;
  code: string;
  name: string;
  category: string;
}

export async function fetchCertificationOptions(): Promise<CertificationOption[]> {
  return api<CertificationOption[]>("/api/certifications");
}

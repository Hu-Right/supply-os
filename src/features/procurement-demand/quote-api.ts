/**
 * 供应商报价 API（仅平台自发布 RFQ）
 *
 * @module features/procurement-demand/quote-api
 * @description 复用 responses 后端：草稿 → 报价行 → 附件 → 提交回执 → 撤回。
 */
import { api } from "@/core/http";

export interface QuoteResponse {
  id: number;
  projectId: number;
  versionNo: number;
  status: string;
  currency: string;
  incoterm: string | null;
  incotermPlace: string | null;
  validityDays: number | null;
  leadTimeDays: number | null;
  taxIncluded: boolean;
  remark: string | null;
  supplierTypeDeclaration: "manufacturer" | "authorized_agent" | "trader" | "other" | null;
  receiptNo: string | null;
  receiptHash: string | null;
  sealedUntil: number;
  submittedAt: number | null;
  withdrawnAt: number | null;
}

export interface QuoteItem {
  id: number;
  itemId: number | null;
  lotId: number | null;
  seq: number;
  unitPrice: string | null;
  quantity: string | null;
  uom: string | null;
  leadTimeDays: number | null;
  moq: string | null;
  brandModel: string | null;
  compliance: unknown;
  remark: string | null;
}

export interface QuoteFile {
  id: number;
  envelope: string;
  docKind: string;
  fileName: string;
  fileHash: string;
  fileSize: number;
  fileUrl: string;
  createdAt: number;
}

export interface QuoteDetail {
  response: QuoteResponse;
  items: QuoteItem[];
  files: QuoteFile[];
  total: string;
}

export interface MyAwardView {
  projectId: number;
  supplierId: number;
  company: string;
  amount: string | null;
  currency: string | null;
  reason: string;
  decidedAt: number;
  reference: string;
}

export interface MyLotAwardView {
  id: number;
  lotId: number;
  lotNo: string;
  lotTitle: string;
  responseId: number;
  supplierId: number;
  company: string;
  amount: string | null;
  currency: string | null;
}

export type MyAwardResult =
  | { kind: "single"; award: MyAwardView }
  | { kind: "lots"; awards: MyLotAwardView[] };

/** 关闭/授标后读取自己的报价，用于展示既有回执和结果（不再创建新草稿）。 */
export async function fetchMyQuoteForProject(projectId: number): Promise<QuoteDetail | null> {
  const list = await api<{ items: Array<{ id: number; projectId: number }> }>("/api/procurement/responses");
  const mine = list.items.find((it) => Number(it.projectId) === projectId);
  if (!mine) return null;
  return api<QuoteDetail>(`/api/procurement/responses/${mine.id}`);
}

/** 项目结束后，供应商查看自己的授标结果（单笔或按标包）。 */
export async function fetchMyAwardResult(projectId: number): Promise<MyAwardResult | null> {
  try {
    const single = await api<{ award: MyAwardView }>(`/api/procurement/projects/${projectId}/award`);
    if (single.award) return { kind: "single", award: single.award };
  } catch {
    // 多标包或无单笔授标时继续尝试按包结果
  }
  try {
    const lots = await api<{ awards: MyLotAwardView[] }>(`/api/procurement/projects/${projectId}/award-lots`);
    if (Array.isArray(lots.awards) && lots.awards.length > 0) return { kind: "lots", awards: lots.awards };
  } catch {
    // 尚未定标或无权查看时不显示结果
  }
  return null;
}

export interface QuoteDraftItemInput {
  itemId: number | null;
  lotId: number | null;
  unitPrice: string;
  quantity: string;
  uom: string;
  leadTimeDays?: number | null;
  brandModel?: string | null;
  remark?: string | null;
}

export async function createQuoteDraft(projectId: number): Promise<QuoteDetail> {
  return api(`/api/procurement/projects/${projectId}/responses`, { method: "POST" });
}

export async function patchQuoteDraft(
  responseId: number,
  patch: {
    currency?: string;
    incoterm?: string | null;
    incotermPlace?: string | null;
    validityDays?: number | null;
    leadTimeDays?: number | null;
    taxIncluded?: boolean;
    remark?: string | null;
    supplierTypeDeclaration?: "manufacturer" | "authorized_agent" | "trader" | "other" | null;
    items?: QuoteDraftItemInput[];
  },
): Promise<{ ok: true; total: string; status: string }> {
  return api(`/api/procurement/responses/${responseId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function uploadQuoteFile(
  responseId: number,
  file: File,
  envelope = "technical",
  docKind = "attachment",
): Promise<{ file: QuoteFile }> {
  const form = new FormData();
  form.append("file", file);
  form.append("envelope", envelope);
  form.append("docKind", docKind);
  return api(`/api/procurement/responses/${responseId}/files`, { method: "POST", body: form });
}

export async function submitQuote(responseId: number): Promise<{
  responseId: number;
  status: string;
  receiptNo: string;
  receiptHash: string;
  submittedAt: number;
  duplicate: boolean;
}> {
  return api(`/api/procurement/responses/${responseId}/submit`, { method: "POST" });
}

export async function withdrawQuote(responseId: number, reason?: string): Promise<{ ok: true }> {
  return api(`/api/procurement/responses/${responseId}/withdraw`, {
    method: "POST",
    body: JSON.stringify({ reason: reason ?? null }),
  });
}

export async function fetchQualificationCheck(
  projectId: number,
): Promise<{ ok: true; missingCertNames: string[] }> {
  return api(`/api/procurement/projects/${projectId}/qualification-check`);
}

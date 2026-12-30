/**
 * 采购方响应/比价 API
 *
 * @module features/procurement-demand/response-buyer-api
 */
import { api } from "@/core/http";

export interface BuyerResponseSummary {
  opened: boolean;
  count: number;
  items: Array<{
    responseId: number;
    supplierId: number;
    company: string;
    status: string;
    total: string | null;
    currency: string | null;
    submittedAt: number | null;
    supplierTypeDeclaration: "manufacturer" | "authorized_agent" | "trader" | "other" | null;
    complianceStatus: string;
    complianceNote: string | null;
    incoterm: string | null;
    incotermPlace: string | null;
    validityDays: number | null;
    leadTimeDays: number | null;
    taxIncluded: boolean;
    remark: string | null;
    files: Array<{ fileName: string; fileUrl: string }>;
  }>;
}

export interface CompareOffer {
  supplierId: number;
  company: string;
  unitPrice: string | null;
  leadTimeDays: number | null;
  brandModel: string | null;
  remark: string | null;
}

export interface CompareMatrix {
  tender: {
    id: number;
    deadlineAt: number | null;
    openedAt: number | null;
    awardMethod: string;
    sealed: boolean;
  };
  items: Array<{
    itemId: number | null;
    lotId: number | null;
    name: string;
    spec: string | null;
    quantity: string | null;
    unit: string | null;
    offers: CompareOffer[];
  }>;
  totals: Array<{
    responseId: number;
    supplierId: number;
    company: string;
    total: string | null;
    currency: string | null;
    complianceStatus: string;
  }>;
}

export const RFQ_COMPLIANCE_CHECK_ITEMS = [
  { key: "submitted_on_time", label: "报价已在截止时间前提交且处于有效状态" },
  { key: "complete_items", label: "报价明细完整，数量、单位和必报项均响应" },
  { key: "qualification", label: "供应商资格及要求的证明文件齐全" },
  { key: "delivery", label: "交期和交付条件符合 RFQ 要求" },
  { key: "payment_terms", label: "付款条件、币种和报价有效期符合要求" },
] as const;

export async function reviewResponseCompliance(
  projectId: number,
  responseId: number,
  decision: "pass" | "fail",
  checklist?: Record<string, boolean>,
  note?: string,
): Promise<{ ok: true; complianceStatus: "pass" | "fail" }> {
  return api(`/api/procurement/responses/${responseId}/compliance`, {
    method: "POST",
    body: JSON.stringify({ projectId, decision, checklist, note }),
  });
}

export async function fetchBuyerResponses(projectId: number): Promise<BuyerResponseSummary> {
  return api(`/api/procurement/projects/${projectId}/responses`);
}

export async function fetchCompareMatrix(projectId: number): Promise<CompareMatrix> {
  return api(`/api/procurement/projects/${projectId}/compare`);
}

export interface AwardLot {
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

export async function fetchAwardLots(projectId: number): Promise<{ awards: AwardLot[] }> {
  return api(`/api/procurement/projects/${projectId}/award-lots`);
}

export async function submitAwardLots(
  projectId: number,
  awards: Array<{ lotId: number; responseId: number }>,
  reason: string,
): Promise<{ ok: true; awards: AwardLot[] }> {
  return api(`/api/procurement/projects/${projectId}/award-lots`, {
    method: "POST",
    body: JSON.stringify({ awards, reason }),
  });
}

export interface SingleAwardView {
  projectId: number;
  supplierId: number;
  company: string;
  amount: string | null;
  currency: string | null;
  reason: string;
  decidedAt: number;
  reference: string;
}

export async function fetchSingleAward(projectId: number): Promise<SingleAwardView | null> {
  try {
    const res = await api<{ award: SingleAwardView }>(`/api/procurement/projects/${projectId}/award`);
    return res.award ?? null;
  } catch {
    return null;
  }
}

export async function submitSingleAward(
  projectId: number,
  responseId: number,
  reason: string,
): Promise<{ ok: true; awardId: number; supplierId: number; amount: string | null }> {
  return api(`/api/procurement/projects/${projectId}/award`, {
    method: "POST",
    body: JSON.stringify({ responseId, reason }),
  });
}

export async function closeProjectAsNoAward(
  projectId: number,
  reason: string,
): Promise<{ ok: true; status: string }> {
  return api(`/api/procurement/projects/${projectId}/no-award`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

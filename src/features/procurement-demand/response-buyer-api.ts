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
  }>;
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

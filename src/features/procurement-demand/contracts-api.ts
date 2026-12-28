/**
 * 中标合同 API 客户端。
 */
import { api } from "@/core/http";

export interface ProcurementContract {
  id: number;
  contractNo: string;
  projectId: number;
  awardSource: "single" | "lot";
  awardId: number;
  supplierId: number;
  supplierName: string;
  title: string;
  scope: string;
  amount: string | null;
  currency: string;
  deliveryDueDate: string;
  paymentTerms: string;
  status: "draft" | "issued" | "accepted" | "completed" | "cancelled";
  createdAt: number;
  issuedAt: number | null;
  acceptedAt: number | null;
  completedAt: number | null;
  cancelledAt: number | null;
  cancelReason: string;
}

export async function fetchProjectContracts(projectId: number): Promise<{
  contracts: ProcurementContract[];
  canGenerate: boolean;
  missingAwards: number;
}> {
  return api(`/api/procurement/projects/${projectId}/contracts`);
}

export async function generateProjectContracts(projectId: number): Promise<{
  created: number;
  contractIds: number[];
}> {
  return api(`/api/procurement/projects/${projectId}/contracts`, { method: "POST", body: {} });
}

export async function transitionContract(
  contractId: number,
  action: "issue" | "accept" | "complete" | "cancel",
  reason?: string,
): Promise<{ id: number; status: string }> {
  return api(`/api/procurement/contracts/${contractId}/transition`, {
    method: "POST",
    body: { action, ...(reason ? { reason } : {}) },
  });
}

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
  milestones: ContractMilestone[];
}

export interface ContractMilestone {
  id: number;
  title: string;
  description: string;
  dueDate: string;
  status: "pending" | "submitted" | "accepted" | "rejected";
  submissionNote: string;
  submittedAt: number | null;
  reviewNote: string;
  reviewedAt: number | null;
  createdAt: number;
  paymentAmount: string | null;
  paymentStatus: "none" | "pending" | "paid";
  paidAt: number | null;
  files: ContractMilestoneFile[];
}

export interface ContractMilestoneFile {
  id: number;
  filename: string;
  fileUrl: string;
  fileHash: string;
  sizeBytes: number;
  uploadedAt: number;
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

export async function createContractMilestone(
  contractId: number,
  input: {
    title: string;
    description?: string;
    dueDate?: string | null;
    paymentAmount?: string | null;
  },
): Promise<{ id: number }> {
  return api(`/api/procurement/contracts/${contractId}/milestones`, {
    method: "POST",
    body: input,
  });
}

export async function transitionContractMilestone(
  milestoneId: number,
  action: "submit" | "accept" | "reject" | "pay",
  note?: string,
): Promise<{ id: number; status: string }> {
  return api(`/api/procurement/milestones/${milestoneId}/transition`, {
    method: "POST",
    body: { action, ...(note ? { note } : {}) },
  });
}

export async function uploadMilestoneFile(
  milestoneId: number,
  file: File,
): Promise<{ id: number; fileUrl: string }> {
  const form = new FormData();
  form.append("file", file);
  return api(`/api/procurement/milestones/${milestoneId}/files`, {
    method: "POST",
    body: form,
  });
}

export async function deleteMilestoneFile(
  milestoneId: number,
  fileId: number,
): Promise<{ ok: true }> {
  return api(`/api/procurement/milestones/${milestoneId}/files/${fileId}`, {
    method: "DELETE",
  });
}

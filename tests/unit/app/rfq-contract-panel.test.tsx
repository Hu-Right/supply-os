import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock, generateMock, transitionMock, tMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  generateMock: vi.fn(),
  transitionMock: vi.fn(),
  tMock: (key: string) => key,
}));

vi.mock("@/core/i18n", () => ({
  useLocale: () => ({
    t: tMock,
  }),
}));

vi.mock("@/features/procurement-demand/contracts-api", () => ({
  fetchProjectContracts: fetchMock,
  generateProjectContracts: generateMock,
  transitionContract: transitionMock,
}));

import { ContractPanel } from "@/features/procurement-demand/ContractPanel";
import type { ProcurementContract } from "@/features/procurement-demand/contracts-api";

const DRAFT: ProcurementContract = {
  id: 3,
  contractNo: "OSCT-2026-000003",
  projectId: 7,
  awardSource: "single",
  awardId: 11,
  supplierId: 5,
  supplierName: "测试供应商",
  title: "采购学生课桌",
  scope: "新学期采购",
  amount: "900.00",
  currency: "CNY",
  deliveryDueDate: "2026-12-31",
  paymentTerms: "验收后付款",
  status: "draft",
  createdAt: 1,
  issuedAt: null,
  acceptedAt: null,
  completedAt: null,
  cancelledAt: null,
  cancelReason: "",
  milestones: [],
};

describe("中标合同面板", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    generateMock.mockReset();
    transitionMock.mockReset();
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it("采购方发出合同后刷新为已发出状态", async () => {
    fetchMock
      .mockResolvedValueOnce({ contracts: [DRAFT], canGenerate: false, missingAwards: 0 })
      .mockResolvedValueOnce({
        contracts: [{ ...DRAFT, status: "issued", issuedAt: 2 }],
        canGenerate: false,
        missingAwards: 0,
      });
    transitionMock.mockResolvedValue({ id: 3, status: "issued" });
    render(<ContractPanel projectId={7} mode="buyer" />);

    await waitFor(() => expect(screen.getByText("采购学生课桌")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "pc_contract_issue" }));

    await waitFor(() => {
      expect(transitionMock).toHaveBeenCalledWith(3, "issue", undefined);
    });
    expect(screen.getByText("pc_contract_status_issued")).toBeInTheDocument();
    expect(screen.getByText("pc_contract_issue_ok")).toBeInTheDocument();
  });

  it("中选供应商接受合同后显示履约中，且不再显示接受按钮", async () => {
    fetchMock
      .mockResolvedValueOnce({
        contracts: [{ ...DRAFT, status: "issued", issuedAt: 2 }],
        canGenerate: false,
        missingAwards: 0,
      })
      .mockResolvedValueOnce({
        contracts: [{ ...DRAFT, status: "accepted", issuedAt: 2, acceptedAt: 3 }],
        canGenerate: false,
        missingAwards: 0,
      });
    transitionMock.mockResolvedValue({ id: 3, status: "accepted" });
    render(<ContractPanel projectId={7} mode="supplier" />);

    await waitFor(() => expect(screen.getByRole("button", { name: "pc_contract_accept" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "pc_contract_accept" }));

    await waitFor(() => {
      expect(transitionMock).toHaveBeenCalledWith(3, "accept", undefined);
    });
    expect(screen.getByText("pc_contract_status_accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "pc_contract_accept" })).not.toBeInTheDocument();
  });
});

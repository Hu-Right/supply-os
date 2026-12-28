import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { askMock, answerMock } = vi.hoisted(() => ({
  askMock: vi.fn(),
  answerMock: vi.fn(),
}));

vi.mock("@/core/i18n", () => ({
  useLocale: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@/features/procurement-demand/api", () => ({
  askProjectQuestion: askMock,
  answerProjectQuestion: answerMock,
}));

import { ProjectQuestionsPanel } from "@/features/procurement-demand/ProjectQuestionsPanel";

const NOW = Math.floor(Date.now() / 1000);

describe("RFQ 提问与答疑面板", () => {
  beforeEach(() => {
    askMock.mockReset();
    answerMock.mockReset();
  });

  it("供应商在报价期内提问：本地追加待答复问题并提示已提交", async () => {
    askMock.mockResolvedValue({ id: 56, status: "pending", createdAt: NOW });
    render(
      <ProjectQuestionsPanel
        projectId={7}
        mode="supplier"
        questions={[]}
        projectStatus="published"
        deadlineAt={NOW + 3600}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("pc_qa_ask_ph"), { target: { value: "能否提供英文图纸？" } });
    fireEvent.click(screen.getByRole("button", { name: "pc_qa_ask_submit" }));

    await waitFor(() => expect(askMock).toHaveBeenCalledWith(7, "能否提供英文图纸？"));
    expect(screen.getByText("能否提供英文图纸？")).toBeInTheDocument();
    expect(screen.getByText("pc_qa_mine")).toBeInTheDocument();
    expect(screen.getByText("pc_qa_ask_ok")).toBeInTheDocument();
  });

  it("采购方发布答复：必须勾选不改变采购条件的声明，成功后问题变为已答复", async () => {
    answerMock.mockResolvedValue({ id: 55, status: "answered", answeredAt: NOW });
    render(
      <ProjectQuestionsPanel
        projectId={7}
        mode="buyer"
        questions={[{
          id: 55,
          question: "能否提供英文图纸？",
          status: "pending",
          answer: null,
          askedAt: NOW,
          answeredAt: null,
          mine: false,
          nonSubstantiveAttestation: false,
        }]}
        projectStatus="published"
        deadlineAt={NOW + 3600}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("pc_qa_answer_ph"), {
      target: { value: "可以提供英文版，详见附件。" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "pc_qa_answer_submit" }));

    await waitFor(() => {
      expect(answerMock).toHaveBeenCalledWith(55, {
        answer: "可以提供英文版，详见附件。",
        nonSubstantiveAttestation: true,
      });
    });
    expect(screen.getByText("pc_qa_answer_ok")).toBeInTheDocument();
    expect(screen.getByText("可以提供英文版，详见附件。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "pc_qa_answer_submit" })).not.toBeInTheDocument();
  });

  it("报价截止后不再显示提问入口", () => {
    render(
      <ProjectQuestionsPanel
        projectId={7}
        mode="supplier"
        questions={[]}
        projectStatus="published"
        deadlineAt={NOW - 1}
      />,
    );
    expect(screen.queryByPlaceholderText("pc_qa_ask_ph")).not.toBeInTheDocument();
    expect(screen.getByText("pc_qa_closed")).toBeInTheDocument();
  });
});

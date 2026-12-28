import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { publishAddendumMock } = vi.hoisted(() => ({
  publishAddendumMock: vi.fn(),
}));

vi.mock("@/core/i18n", () => ({
  useLocale: () => ({
    t: (key: string, params?: { version?: number }) => (
      params?.version == null ? key : `${key}:${params.version}`
    ),
  }),
}));

vi.mock("@/features/procurement-demand/api", () => ({
  publishAddendum: publishAddendumMock,
}));

import { AddendumPanel } from "@/app/(zh)/(public)/rfq/[id]/publish/AddendumPanel";

describe("已发布 RFQ 的补遗入口", () => {
  beforeEach(() => {
    publishAddendumMock.mockReset();
  });

  it("未填标题/正文或未声明不改变实质性条件时不请求服务端", () => {
    render(<AddendumPanel projectId={9} onPublished={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "pc_addendum_submit" }));

    expect(screen.getByText("pc_addendum_required")).toBeInTheDocument();
    expect(publishAddendumMock).not.toHaveBeenCalled();
  });

  it("提交澄清/更正时携带类型与声明，成功后刷新详情并提示公告版本", async () => {
    const onPublished = vi.fn(async () => undefined);
    publishAddendumMock.mockResolvedValue({
      amendmentNo: 2,
      noticeVersion: 3,
      contentHash: "hash",
    });
    render(<AddendumPanel projectId={9} onPublished={onPublished} />);

    fireEvent.change(screen.getByLabelText("pc_addendum_type"), { target: { value: "correction" } });
    fireEvent.change(screen.getByLabelText("pc_addendum_title_label"), { target: { value: "  更正交付地点  " } });
    fireEvent.change(screen.getByLabelText("pc_addendum_body_label"), { target: { value: "  原交付地点文字有误，现更正为杭州市。  " } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "pc_addendum_submit" }));

    await waitFor(() => {
      expect(publishAddendumMock).toHaveBeenCalledWith(9, {
        title: "更正交付地点",
        body: "原交付地点文字有误，现更正为杭州市。",
        changeType: "correction",
        nonSubstantiveAttestation: true,
      });
    });
    expect(onPublished).toHaveBeenCalledTimes(1);
    expect(screen.getByText("pc_addendum_success:3")).toBeInTheDocument();
  });
});

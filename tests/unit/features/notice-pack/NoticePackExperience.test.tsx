import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";

const fetchNoticePackOrder = vi.fn();

vi.mock("@/core/i18n", () => ({
  useLocale: () => ({ t: (key: string) => key, locale: "zh" }),
}));
vi.mock("@/core/auth", () => ({
  useOptionalAuth: vi.fn(),
}));
vi.mock("@/shared/components/PaymentModalCore", () => ({ default: () => null }));
vi.mock("@/features/notice-pack/api", () => ({
  fetchNoticePackOrder: (...args: unknown[]) => fetchNoticePackOrder(...args),
  createNoticePackOrder: vi.fn(),
  noticePackDeliverableUrl: (orderNo: string, docType: string) => `/download/${orderNo}/${docType}`,
}));

import { NoticePackExperience } from "@/features/notice-pack/NoticePackExperience";
import { useOptionalAuth } from "@/core/auth";

const useOptionalAuthMock = vi.mocked(useOptionalAuth);

function appendPreviewSection() {
  const desc = document.createElement("div");
  desc.id = "section-desc";
  desc.getBoundingClientRect = () => ({
    top: 100, bottom: 200, left: 0, right: 0, width: 0, height: 0, x: 0, y: 100, toJSON: () => ({}),
  });
  document.body.appendChild(desc);
}

function renderWithPreview(noticeId = 42, withPreview = true) {
  if (withPreview) appendPreviewSection();
  return render(
    <NoticePackExperience noticeId={noticeId} noticeTitle="Test notice" isLoggedIn locked />,
  );
}

describe("NoticePackExperience — 停留触发弹窗（不显示常驻卡片）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    fetchNoticePackOrder.mockReset();
    fetchNoticePackOrder.mockResolvedValue({ order: null });
    useOptionalAuthMock.mockReturnValue({
      authUser: { email: "free@example.com", phone: "138****8000", phoneVerified: 1 },
    } as never);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll("#section-desc").forEach((el) => el.remove());
  });

  async function flush() {
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("未满 15 秒不出现任何卡片或弹窗；满 15 秒直接弹窗", async () => {
    renderWithPreview();
    await flush();
    await flush();
    expect(screen.queryByText("noticePackModalTitle")).toBeNull();
    expect(screen.queryByText("noticePackPromoTitle")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(14_000); });
    expect(screen.queryByText("noticePackModalTitle")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByText("noticePackModalTitle")).toBeInTheDocument();
    expect(screen.getByText("noticePackDocProcurement")).toBeInTheDocument();
    expect(screen.getByText("noticePackDocBuyer")).toBeInTheDocument();
    expect(screen.getByText("noticePackSlaText")).toBeInTheDocument();
    expect(screen.getByText("noticePackPhoneWillContact")).toBeInTheDocument();
  });

  it("关闭后本页不再重复弹；重新进入页面会重新提示（不再被 7 天冷却挡住）", async () => {
    const first = renderWithPreview();
    await flush();
    await flush();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByText("noticePackModalTitle")).toBeInTheDocument();
    expect(screen.getByText("noticePackDocProcurement")).toBeInTheDocument();
    expect(screen.getByText("noticePackDocBuyer")).toBeInTheDocument();
    // 联系方式取账号注册信息，弹窗里不再让人重复填写
    expect(screen.queryByText("noticePackContactLabel")).toBeNull();
    expect(screen.queryByPlaceholderText("noticePackContactPhonePlaceholder")).toBeNull();
    fireEvent.click(screen.getByText("noticePackClose"));
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(screen.queryByText("noticePackModalTitle")).toBeNull();

    first.unmount();
    document.querySelectorAll("#section-desc").forEach((el) => el.remove());
    fetchNoticePackOrder.mockResolvedValue({ order: null });
    renderWithPreview();
    await flush();
    await flush();
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(screen.getByText("noticePackModalTitle")).toBeInTheDocument();
  });

  it("不需要滚动到试读区，试读区不存在也按活跃停留 15 秒弹窗", async () => {
    renderWithPreview(42, false);
    await flush();
    await flush();
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(screen.getByText("noticePackModalTitle")).toBeInTheDocument();
  });

  it("已购买订单不弹提示，改为展示进度与下载入口", async () => {
    fetchNoticePackOrder.mockResolvedValue({
      order: {
        orderNo: "NP1", noticeId: 42, noticeTitle: "Test notice", buyerName: null, countryCode: null,
        deadlineAt: null, sourceUrl: null, amount: 500, currency: "CNY", status: "in_progress",
        assignedTo: "客服小王", assignedAt: null, paidAt: "2026-12-21T00:00:00.000Z", deliveredAt: null,
        createdAt: "2026-12-21T00:00:00.000Z",
        deliverables: [
          { docType: "procurement_detail", sortNo: 1, status: "delivered", originalName: "采购详情.pdf", mimeType: "application/pdf", sizeBytes: 10, deliveredAt: null },
          { docType: "website_guide", sortNo: 2, status: "pending", originalName: null, mimeType: null, sizeBytes: null, deliveredAt: null },
          { docType: "competitor_research", sortNo: 3, status: "pending", originalName: null, mimeType: null, sizeBytes: null, deliveredAt: null },
          { docType: "buyer_analysis", sortNo: 4, status: "pending", originalName: null, mimeType: null, sizeBytes: null, deliveredAt: null },
        ],
      },
    });
    renderWithPreview();
    await flush();
    await flush();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(screen.queryByText("noticePackModalTitle")).toBeNull();
    expect(screen.getByText("noticePackPurchasedTitle")).toBeInTheDocument();
    expect(screen.getByText(/客服小王/)).toBeInTheDocument();
    expect(screen.getByText("noticePackDownload")).toBeInTheDocument();
  });

  it("账号没有已验证手机号：显示绑定提示，购买按钮禁用", async () => {
    useOptionalAuthMock.mockReturnValue({
      authUser: { email: "free@example.com", phone: null, phoneVerified: 0 },
    } as never);
    renderWithPreview();
    await flush();
    await flush();
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(screen.getByText("noticePackPhoneRequired")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "noticePackBuyCta" })).toBeDisabled();
  });
});

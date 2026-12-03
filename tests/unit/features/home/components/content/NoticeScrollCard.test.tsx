/**
 * 首页公告滚动卡渲染回归钉（2026-12-03 切新主表 notice）
 * @module tests/unit/features/home/components/content/NoticeScrollCard
 * @description 卡片字段直接使用 notice 新列（id / title_orig / procurement_type /
 *              amount_value / deadline_at），链接指向 v2 详情。
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { NoticeScrollCard } from "@/features/home/components/content/NoticeScrollCard";
import type { HomeNoticeCard } from "@/types/home-notice";

const t = (key: string) => key;

const item: HomeNoticeCard = {
  id: 12345,
  sourceNoticeId: "UN-12345",
  titleOrig: "Digital imaging equipment procurement",
  procurementType: 1,
  countryCode: "CN",
  buyerNameRaw: "UNOPS",
  buyerNameZh: null,
  deadlineAt: Math.floor(Date.now() / 1000) + 10 * 86400,
  deadlineType: 1,
  deadlinePrecision: 2,
  deadlineTimezone: null,
  timezoneSource: 1,
  amountValue: "50000.00",
  amountCurrency: "USD",
};

describe("NoticeScrollCard", () => {
  it("hot 变体：渲染标题与国家显示名", () => {
    render(<NoticeScrollCard notice={item} locale="en" t={t} variant="hot" />);
    expect(screen.getByText(/Digital imaging equipment procurement/)).toBeInTheDocument();
    expect(screen.getByText(/China/)).toBeInTheDocument();
  });

  it("链接指向正常详情 /procurement/notice/<notice.id>/detail", () => {
    render(<NoticeScrollCard notice={item} locale="en" t={t} variant="hot" />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/procurement/notice/12345/detail?from=%2Fprocurement");
  });

  it("rfq 变体：显示询价徽章且不因缺字段崩溃", () => {
    render(<NoticeScrollCard notice={item} locale="en" t={t} variant="rfq" />);
    expect(screen.getByText("homeRfqBadge")).toBeInTheDocument();
    expect(screen.getByText(/China/)).toBeInTheDocument();
  });
});

/**
 * 公告描述区「不挂翻译状态文案」契约（2026-11-29）
 *
 * @description 用户口径：原文下方不出现「翻译暂不可用 / AI 翻译中 / 暂无平台整理内容」。
 *              这三句已从组件移除，任何 props 组合都不得渲染；
 *              空态只靠「平台整理」tab 置灰表达。
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NoticeDescriptionSection } from "@/features/procurement/components/NoticeDescriptionSection";

vi.mock("@/core/i18n", () => ({
  useLocale: () => ({ t: (key: string) => key, locale: "zh" }),
}));

const base = {
  curatedAvailable: false,
  showOriginal: false,
  toggleOriginal: () => {},
  displayDescription: "正文内容",
};

describe("NoticeDescriptionSection 不渲染翻译状态文案", () => {
  it("整理内容缺失（落到原文）时不出现任何翻译状态", () => {
    render(<NoticeDescriptionSection {...base} />);
    expect(screen.queryByText("procurement_translateFailed")).toBeNull();
    expect(screen.queryByText("procurement_translating")).toBeNull();
    expect(screen.queryByText("本公告暂无平台整理内容，已展示官方原文。")).toBeNull();
  });

  it("切到官方原文时不出现任何翻译状态", () => {
    render(<NoticeDescriptionSection {...base} showOriginal />);
    expect(screen.queryByText("procurement_translateFailed")).toBeNull();
    expect(screen.queryByText("procurement_translating")).toBeNull();
    expect(screen.queryByText("本公告暂无平台整理内容，已展示官方原文。")).toBeNull();
  });

  it("整理内容可用时正常出正文与免责声明，仍无翻译状态", () => {
    render(
      <NoticeDescriptionSection
        {...base}
        curatedAvailable
        displayDescription="整理后的内容"
      />,
    );
    expect(screen.getByText("整理后的内容")).toBeTruthy();
    expect(screen.queryByText("procurement_translateFailed")).toBeNull();
    expect(screen.queryByText("procurement_translating")).toBeNull();
  });

  it("整理内容不可用时展示官方原文正文，且不叠加提示句", () => {
    render(<NoticeDescriptionSection {...base} displayDescription="Item No.: 1" />);
    expect(screen.getByText("Item No.: 1")).toBeTruthy();
    expect(screen.queryByText(/已展示官方原文/)).toBeNull();
  });
});

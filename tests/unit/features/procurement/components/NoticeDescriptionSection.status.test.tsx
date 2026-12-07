/**
 * 公告描述区：整理缺失提示契约（2026-12-07 用户口径）
 *
 * @description 整理内容缺失时，除了「平台整理」tab 置灰，还必须明确提示
 *              「本公告暂无平台整理，已展示官方原文」；不出现「翻译中/翻译失败」，
 *              避免用户把置灰 tab 误读成「账号看不到内容」。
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

describe("NoticeDescriptionSection 整理缺失提示", () => {
  it("整理内容缺失（落到原文）时提示已展示官方原文，且不出现翻译状态", () => {
    render(<NoticeDescriptionSection {...base} />);
    expect(screen.getByText("本公告暂无平台整理，已展示官方原文。")).toBeTruthy();
    expect(screen.queryByText("procurement_translateFailed")).toBeNull();
    expect(screen.queryByText("procurement_translating")).toBeNull();
  });

  it("切到官方原文时仍提示暂无平台整理", () => {
    render(<NoticeDescriptionSection {...base} showOriginal />);
    expect(screen.getByText("本公告暂无平台整理，已展示官方原文。")).toBeTruthy();
    expect(screen.queryByText("procurement_translateFailed")).toBeNull();
    expect(screen.queryByText("procurement_translating")).toBeNull();
  });

  it("整理内容可用时正常出正文与免责声明，不显示缺失提示", () => {
    render(
      <NoticeDescriptionSection
        {...base}
        curatedAvailable
        displayDescription="整理后的内容"
      />,
    );
    expect(screen.getByText("整理后的内容")).toBeTruthy();
    expect(screen.queryByText("本公告暂无平台整理，已展示官方原文。")).toBeNull();
    expect(screen.getByText(/平台整理内容由系统从官方文件自动抽取/)).toBeTruthy();
    expect(screen.queryByText("procurement_translateFailed")).toBeNull();
    expect(screen.queryByText("procurement_translating")).toBeNull();
  });

  it("整理不可用时展示官方原文正文与提示句", () => {
    render(<NoticeDescriptionSection {...base} displayDescription="Item No.: 1" />);
    expect(screen.getByText("Item No.: 1")).toBeTruthy();
    expect(screen.getByText("本公告暂无平台整理，已展示官方原文。")).toBeTruthy();
  });
});

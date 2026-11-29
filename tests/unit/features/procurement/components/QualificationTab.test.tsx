/**
 * 资格条件 Tab 门控测试
 *
 * @description 三段结构（强制项 / 评分项 / 加分项）：qualification_access 是独立权益，
 *              free 档打开后即使正文仍 coreLocked，也应直接展示三组要求，而不是走会员锁定面板。
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QualificationTab } from "@/features/procurement/components/NoticeDetail/QualificationTab";
import type { NoticeDetailItem } from "@/types";

vi.mock("@/core/i18n", () => ({
  useLocale: () => ({ locale: "zh", t: (key: string) => key }),
}));

const notice = {
  noticePk: 1,
  registrationLevel: "basic",
  requirements: [
    { seq: 1, type: "certification", importance: "mandatory", title: "具备 SASO 认证", confidence: 0.9 },
    { seq: 2, type: "experience", importance: "scored", title: "近三年同类业绩", confidence: 0.8 },
    { seq: 3, type: "language", importance: "preferred", title: "英文技术文件", confidence: 0.9 },
  ],
} as NoticeDetailItem;

describe("QualificationTab — 资格条件独立权益", () => {
  it("qualification_access 放行时，coreLocked 也应展示三组要求", () => {
    render(<QualificationTab notice={notice} coreAccessible={false} qualificationAccessible />);
    expect(screen.getByText("detail_reqGroupMandatory · 1")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupScored · 1")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupPreferred · 1")).toBeInTheDocument();
    expect(screen.getByText("具备 SASO 认证")).toBeInTheDocument();
    expect(screen.queryByText("detail_qualLockedIntro")).not.toBeInTheDocument();
  });

  it("资格权益未放行时仍展示锁定面板（列出三组）", () => {
    render(<QualificationTab notice={notice} coreAccessible={false} qualificationAccessible={false} />);
    expect(screen.getByText("detail_qualLockedIntro")).toBeInTheDocument();
    expect(screen.getByText(/detail_reqGroupMandatoryHint/)).toBeInTheDocument();
    expect(screen.queryByText("具备 SASO 认证")).not.toBeInTheDocument();
  });

  it("coreAccessible=true 时同样展示三组", () => {
    render(<QualificationTab notice={notice} coreAccessible />);
    expect(screen.getByText("具备 SASO 认证")).toBeInTheDocument();
  });
});

/**
 * 资格条件 Tab —— 三组展开（强制项 / 评分项 / 加分项）
 *
 * @description requirements 存在时按 importance 分三组逐条展开；
 *              无 requirements 时三组占位并说明未抽取（结构不塌）。
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QualificationTab } from "@/features/procurement/components/NoticeDetail/QualificationTab";
import type { NoticeDetailItem } from "@/types";

vi.mock("@/core/i18n", () => ({
  useLocale: () => ({ locale: "zh", t: (key: string) => key }),
}));

const base = { noticePk: 1, registrationLevel: "basic" } as NoticeDetailItem;

describe("QualificationTab — 三组展开", () => {
  it("按强制/评分/加分分组渲染，并标出低置信度为待核验", () => {
    const notice = {
      ...base,
      requirements: [
        { seq: 1, type: "certification", importance: "mandatory", title: "具备 SASO 认证", rawText: "原文片段A", confidence: 0.9 },
        { seq: 2, type: "experience", importance: "scored", title: "近三年同类业绩", confidence: 0.5 },
        { seq: 3, type: "language", importance: "preferred", title: "英文技术文件", confidence: 0.8 },
      ],
    } as NoticeDetailItem;

    render(<QualificationTab notice={notice} coreAccessible />);

    expect(screen.getByText("detail_reqGroupMandatory · 1")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupScored · 1")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupPreferred · 1")).toBeInTheDocument();
    expect(screen.getByText("具备 SASO 认证")).toBeInTheDocument();
    expect(screen.getByText("近三年同类业绩")).toBeInTheDocument();
    // confidence=0.5 < 0.6 → 待核验
    expect(screen.getByText("detail_reqVerify")).toBeInTheDocument();
    // 原文与标题不同 → 折叠区出现
    expect(screen.getByText("detail_reqViewOriginal")).toBeInTheDocument();
  });

  it("某一组为空时该组显示占位，另两组正常展开", () => {
    const notice = {
      ...base,
      requirements: [
        { seq: 1, type: "certification", importance: "mandatory", title: "具备 ISO 9001", confidence: 0.9 },
      ],
    } as NoticeDetailItem;

    render(<QualificationTab notice={notice} coreAccessible />);
    expect(screen.getByText("detail_reqGroupMandatory · 1")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupScored · 0")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupScoredEmpty")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupPreferredEmpty")).toBeInTheDocument();
  });

  it("无结构化要求时三组占位 + 未抽取说明", () => {
    render(<QualificationTab notice={base} coreAccessible />);
    expect(screen.getByText("detail_reqGroupMandatoryEmpty")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupScoredEmpty")).toBeInTheDocument();
    expect(screen.getByText("detail_reqGroupPreferredEmpty")).toBeInTheDocument();
    expect(screen.getByText("detail_reqNotExtracted")).toBeInTheDocument();
  });
});

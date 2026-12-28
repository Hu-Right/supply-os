import { describe, expect, it } from "vitest";
import { resolveProjectDisplayStatus } from "@/features/procurement-demand/project-status";

const NOW = 2_000_000_000;

describe("resolveProjectDisplayStatus", () => {
  it("报价未截止的平台已发布需求显示为平台已发布", () => {
    expect(
      resolveProjectDisplayStatus(
        { status: "published", closeReason: "", quoteDeadlineAt: NOW + 1 },
        NOW,
      ),
    ).toBe("published");
  });

  it("报价截止时间到达后显示为已到期（即使项目仍等待评审/定标）", () => {
    expect(
      resolveProjectDisplayStatus(
        { status: "published", closeReason: "", quoteDeadlineAt: NOW },
        NOW,
      ),
    ).toBe("expired");
    expect(
      resolveProjectDisplayStatus(
        { status: "published", closeReason: "", quoteDeadlineAt: NOW - 60 },
        NOW,
      ),
    ).toBe("expired");
  });

  it("已撤回与到期关闭分别显示为已撤回、已到期", () => {
    expect(
      resolveProjectDisplayStatus(
        { status: "closed", closeReason: "withdrawn", quoteDeadlineAt: NOW - 60 },
        NOW,
      ),
    ).toBe("withdrawn");
    expect(
      resolveProjectDisplayStatus(
        { status: "closed", closeReason: "expired", quoteDeadlineAt: NOW - 60 },
        NOW,
      ),
    ).toBe("expired");
  });

  it("授标、无授标与取消等关闭原因统一归为已关闭", () => {
    for (const closeReason of ["awarded", "no_award", "cancelled"]) {
      expect(
        resolveProjectDisplayStatus(
          { status: "closed", closeReason, quoteDeadlineAt: NOW - 60 },
          NOW,
        ),
      ).toBe("closed");
    }
  });
});

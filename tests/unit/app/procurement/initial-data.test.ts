/**
 * /procurement 首屏直出的降级边界：
 * 带高级语法（-排除 / "短语"）时服务端不知道登录权益，不能直出，
 * 否则匿名首屏与客户端降级结果会闪一次。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { searchUnified } = vi.hoisted(() => ({ searchUnified: vi.fn() }));

vi.mock("@/lib/db/pool", () => ({ getPool: vi.fn(() => ({})) }));
vi.mock("@/lib/services/search-orchestrator", () => ({ searchUnified }));

import { loadProcurementInitial } from "@/app/(zh)/(public)/procurement/initial-data";

describe("loadProcurementInitial", () => {
  beforeEach(() => {
    searchUnified.mockReset();
    searchUnified.mockResolvedValue({ items: [], total: 0, pageSize: 10 });
  });

  it("普通 q：正常直出", async () => {
    const initial = await loadProcurementInitial({ q: "medical supply", matchMode: "any" });
    expect(initial).toEqual({ items: [], total: 0, pageSize: 10 });
    expect(searchUnified).toHaveBeenCalledTimes(1);
    expect(searchUnified.mock.calls[0][1]).toMatchObject({ q: "medical supply", matchMode: "any" });
  });

  it("含排除词/短语：跳过首屏，交给客户端权益感知接口", async () => {
    expect(await loadProcurementInitial({ q: "medical -supply" })).toBeUndefined();
    expect(await loadProcurementInitial({ q: '"medical supply"' })).toBeUndefined();
    expect(searchUnified).not.toHaveBeenCalled();
  });

  it("任一匹配超过 4 个词：跳过首屏，避免 2^N 计数拖慢 TTFB", async () => {
    expect(
      await loadProcurementInitial({ q: "a b c d e", matchMode: "any" }),
    ).toBeUndefined();
    expect(searchUnified).not.toHaveBeenCalled();
  });
});

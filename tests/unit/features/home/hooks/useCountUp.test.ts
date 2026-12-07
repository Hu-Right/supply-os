import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCountUp } from "@/shared/hooks/useCountUp";

describe("useCountUp", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("target=0 时返回 0", () => {
    const { result } = renderHook(() => useCountUp(0));
    expect(result.current).toBe(0);
  });

  it("水合后从 0 开始，按 duration 数到 target", () => {
    const { result } = renderHook(() => useCountUp(100, 1000));
    // 首帧（layout effect 之后、浏览器绘制之前）已归零，用户看到的是 0 → 100 的跳动
    expect(result.current).toBe(0);

    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current).toBeGreaterThan(0);
    expect(result.current).toBeLessThan(100);

    act(() => { vi.advanceTimersByTime(600); });
    expect(result.current).toBe(100);
  });

  it("duration 结束后稳定在 target", () => {
    const { result } = renderHook(() => useCountUp(42, 500));

    // 快进超过 duration
    act(() => { vi.advanceTimersByTime(600); });
    expect(result.current).toBe(42);
  });

  it("target 变更时从当前显示值继续缓动，不重新归零", () => {
    const { result, rerender } = renderHook(
      ({ target }) => useCountUp(target, 1000),
      { initialProps: { target: 100 } },
    );

    act(() => { vi.advanceTimersByTime(1100); });
    expect(result.current).toBe(100);

    // 变更 target — 从当前显示值 100 缓动到 200，不回到 0
    rerender({ target: 200 });
    act(() => { vi.advanceTimersByTime(20); });
    expect(result.current).toBeGreaterThanOrEqual(100);
    expect(result.current).toBeLessThan(200);

    act(() => { vi.advanceTimersByTime(1100); });
    expect(result.current).toBe(200);
  });
});

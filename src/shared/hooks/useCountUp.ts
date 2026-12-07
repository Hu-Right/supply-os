/**
 * 数字跳动动画 Hook
 * Count-up Animation Hook
 *
 * @module shared/hooks/useCountUp
 * @description 两个约束同时成立：
 *  1) **SSR 首帧输出真实数字**——爬虫/AI 不执行 JS，HTML 里绝不能是 0（报告 P0 事故）；
 *  2) **用户看到的是 0 → 实际值的跳动**——水合完成后、首帧绘制之前把显示值归零，
 *     再用 easeOutQuart 数上去；用 layout effect 保证不会先闪一下终值。
 * 仅在 target 变化时从「当前显示值」缓动到新目标（不重新归零，避免数据刷新时数字乱跳）。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** 服务端没有 layout effect；用 effect 占位避免 SSR 警告，客户端水合后走真正的 layout effect */
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** 数字跳动动画 — SSR 输出 target；水合后从 0 数到 target；target 变化时从当前值缓动 */
export function useCountUp(target: number, duration = 1500): number {
  // 初值 = target：SSR 与 hydration 首帧都渲染真实数字（不能是 0）。
  const [count, setCount] = useState(target);
  /** 上一次已渲染的值：数据刷新时从这里开始缓动，避免跳变 */
  const shownRef = useRef(target);
  /** 是否为首次挂载（区分「水合后归零动画」与「target 变更动画」） */
  const prevTargetRef = useRef<number | null>(null);

  const animate = useCallback((from: number, to: number) => {
    const startTime = Date.now();
    const timer = setInterval(() => {
      const progress = Math.min((Date.now() - startTime) / duration, 1);
      // easeOutQuart
      const eased = 1 - Math.pow(1 - progress, 4);
      const value = Math.floor(from + (to - from) * eased);
      shownRef.current = value;
      setCount(value);
      if (progress >= 1) {
        shownRef.current = to;
        setCount(to);
        clearInterval(timer);
      }
    }, 16);
    return () => clearInterval(timer);
  }, [duration]);

  useIsomorphicLayoutEffect(() => {
    const isFirstMount = prevTargetRef.current === null;
    prevTargetRef.current = target;

    if (isFirstMount) {
      const reduceMotion =
        typeof window !== "undefined" && typeof window.matchMedia === "function"
          ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
          : false;
      // 无障碍：用户要求减少动态效果，或本来就没有可数的量 → 直接显示终值
      const skipAnimation = reduceMotion || target <= 0;
      shownRef.current = skipAnimation ? target : 0;
      setCount(shownRef.current);
      if (skipAnimation) return;
      return animate(0, target);
    }

    const from = shownRef.current;
    if (from === target) return;
    return animate(from, target);
  }, [target, animate]);

  return count;
}

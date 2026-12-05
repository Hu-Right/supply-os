/**
 * 机构名相似度（P2 判重候选召回）：只做确定性 token 比较，不调用 LLM。
 */
import { describe, it, expect } from "vitest";

import {
  buyerNameTokens,
  scoreBuyerNames,
  isPlausibleDedupeCandidate,
} from "@/lib/services/buyer/similarity";

describe("buyerNameTokens", () => {
  it("去标点/大小写归一/去法律形式与虚词", () => {
    expect(buyerNameTokens("Ministry of Health, Ghana")).toEqual(["MINISTRY", "HEALTH", "GHANA"]);
    expect(buyerNameTokens("Acme Trading Co., Ltd.")).toEqual(["ACME", "TRADING"]);
    expect(buyerNameTokens("The National Health Service")).toEqual(["NATIONAL", "HEALTH", "SERVICE"]);
  });

  it("中文/非拉丁名保留，单字 token 丢弃、去重", () => {
    expect(buyerNameTokens("中华人民共和国财政部")).toEqual(["中华人民共和国财政部"]);
    expect(buyerNameTokens("A B Ministry Ministry")).toEqual(["MINISTRY"]);
  });
});

describe("scoreBuyerNames", () => {
  it("完全一致 → containment/jaccard 均为 1", () => {
    const a = buyerNameTokens("Ministry of Health");
    const s = scoreBuyerNames(a, buyerNameTokens("Ministry of Health"));
    expect(s.containment).toBe(1);
    expect(s.jaccard).toBe(1);
  });

  it("包含关系：缩写/后缀差异仍高", () => {
    const s = scoreBuyerNames(
      buyerNameTokens("Ministry of Health (MoH)"),
      buyerNameTokens("Ministry of Health"),
    );
    expect(s.shared).toBe(2);
    expect(s.containment).toBe(1);
  });

  it("空集合 → 0", () => {
    expect(scoreBuyerNames([], ["A", "B"])).toEqual({ shared: 0, containment: 0, jaccard: 0 });
  });
});

describe("isPlausibleDedupeCandidate", () => {
  it("交集至少 2 且达到阈值才召回", () => {
    expect(isPlausibleDedupeCandidate({ shared: 2, containment: 1, jaccard: 0.6 })).toBe(true);
    expect(isPlausibleDedupeCandidate({ shared: 1, containment: 1, jaccard: 1 })).toBe(false);
    expect(isPlausibleDedupeCandidate({ shared: 2, containment: 0.4, jaccard: 0.2 })).toBe(false);
  });
});

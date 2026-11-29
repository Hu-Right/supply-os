/**
 * 平台整理渲染器测试
 *
 * @description 五段式模板：段落齐全、品目逐条不合并、缺数据写「未披露」、
 *              中英各用各的标点、英文版优先用原文片段。
 */
import { describe, it, expect } from "vitest";
import { renderCurated } from "@/lib/services/notice-public/render-curated";

const base = {
  notice: {
    title: "Supply of Trail Aggregate",
    buyerName: "National Park Service",
    incoterm: "FOB DESTINATION",
    paymentTerms: "EFT via SAM",
    deliveryDaysRequired: 45,
    contractDurationDays: 242,
    estimatedValue: "120000",
    currencyCode: "USD",
    timeline: { questionsDeadline: "8/11/2026 1700 ET", deliveryRaw: "final load no later than 5/1/2027" },
  },
  items: [
    { code: "PM01", nameZh: "步道集料（基础项）", nameEn: "Base Item", quantity: 1000, unit: "tons", specs: { 规格: "TSA 级配", 包装: "散装" } },
    { nameZh: "步道集料（选项1）", nameEn: "Option 1", quantity: 250, unit: "tons", specs: null },
  ],
  requirements: [
    { type: "certification", importance: "mandatory", title: "仅限小型企业投标", rawText: "Solicitation set-aside for small business entities only." },
    { type: "experience", importance: "scored", title: "阿拉斯加类似交付经验", rawText: "Experience – past delivery of similar equipment to Alaska." },
  ],
};

describe("renderCurated — 五段式", () => {
  it("五个段落标题齐全（中英各一套）", () => {
    const { zh, en } = renderCurated(base);
    for (const h of ["一、项目概况", "二、采购内容", "三、关键商务条款", "四、资格要求", "五、投标要点"]) {
      expect(zh).toContain(h);
    }
    for (const h of ["1. Overview", "2. Scope of supply", "3. Key commercial terms", "4. Qualification requirements", "5. Bidding notes"]) {
      expect(en).toContain(h);
    }
  });

  it("采购内容逐条渲染，不合并、不遗漏", () => {
    const { zh } = renderCurated(base);
    expect(zh).toContain("1. PM01 步道集料（基础项）");
    expect(zh).toContain("2. 步道集料（选项1）");
    expect(zh).toContain("1,000 tons");
    expect(zh).toContain("250 tons");
    // 品目数写进段落标题
    expect(zh).toContain("二、采购内容（2 个品目）");
  });

  it("缺数据时段落不消失，写「未披露」", () => {
    const { zh } = renderCurated({ notice: {}, items: [], requirements: [] });
    for (const h of ["一、项目概况", "二、采购内容", "三、关键商务条款", "四、资格要求", "五、投标要点"]) {
      expect(zh).toContain(h);
    }
    expect(zh).toContain("未披露");
  });

  it("中文用中文标点，英文用英文标点", () => {
    const { zh, en } = renderCurated(base);
    expect(zh).toContain("：");
    expect(zh).toContain("；");
    expect(en).not.toContain("：");
    expect(en).toContain(": ");
  });

  it("英文版要求用原文片段，避免中英混排", () => {
    const { en } = renderCurated(base);
    expect(en).toContain("Solicitation set-aside for small business entities only.");
    expect(en).not.toContain("仅限小型企业投标");
  });

  it("资格要求按强制/评分标注", () => {
    const { zh } = renderCurated(base);
    expect(zh).toContain("【强制】仅限小型企业投标");
    expect(zh).toContain("【评分】阿拉斯加类似交付经验");
  });

  it("交付期原文进商务条款，提问截止进概况", () => {
    const { zh } = renderCurated(base);
    const idxCommercial = zh.indexOf("三、关键商务条款");
    expect(idxCommercial).toBeGreaterThan(-1);
    // 提问截止在商务条款之前（即概况段）
    expect(zh.indexOf("提问截止")).toBeGreaterThan(-1);
    expect(zh.indexOf("提问截止")).toBeLessThan(idxCommercial);
    // 交付期原文在商务条款之后
    expect(zh.indexOf("交付期原文")).toBeGreaterThan(idxCommercial);
  });
});

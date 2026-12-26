import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import membershipZh from "@/core/i18n/locales/zh/membership.json";
import procurementZh from "@/core/i18n/locales/zh/procurement.json";
import { PLAN_LABEL } from "@/features/billing/billing-model";

describe("会员产品口径与公告统计文案", () => {
  it("会员页、计费订单使用同一组套餐名称", () => {
    expect(membershipZh.tierPersonal).toBe("个人会员");
    expect(membershipZh.tierBusiness).toBe("企业基础会员");
    expect(membershipZh.tierConcierge).toBe("企业尊享会员");
    expect(PLAN_LABEL.business_m).toBe("企业基础会员 · 月付");
    expect(PLAN_LABEL.concierge_y).toBe("企业尊享会员 · 年付");
  });

  it("官网不再把已下架的机构/API 版写成可购买套餐", () => {
    expect(membershipZh.contactQrHint).not.toMatch(/机构|API/);
    const faq = readFileSync(
      join(process.cwd(), "src/app/(zh)/(public)/faq/page.tsx"),
      "utf8",
    );
    expect(faq).toContain("企业基础会员、企业尊享会员");
    expect(faq).toContain("目前官网公开的会员套餐不包含独立的机构/API 版");
    expect(faq).not.toContain("机构/API 版套餐提供数据接口与授权使用");
  });

  it("结果数使用确定数字，不再显示与首页统计冲突的加号", () => {
    expect(procurementZh.procurement_resultsCount).toBe("找到 {count} 条采购公告");
  });
});

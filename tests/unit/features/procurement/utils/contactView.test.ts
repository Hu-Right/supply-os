import { describe, it, expect } from "vitest";
import { toContactView, toContactViews } from "@/features/procurement/utils/contactView";

describe("contactView — 联系人 JSON 归一", () => {
  it("字符串联系人 → 原文兜底", () => {
    expect(toContactView("  buyer@example.com ")).toEqual({
      name: "",
      role: "",
      email: "",
      phone: "",
      raw: "buyer@example.com",
    });
  });

  it("数字 role 是抽取侧枚举码：不转成可展示角色，title 可兜底", () => {
    const base = { name: "Jane", role: 1, email: "jane@example.com", phone: null, title: null };
    expect(toContactView(base).role).toBe("");
    expect(toContactView({ ...base, title: "Deputy Manager" }).role).toBe("Deputy Manager");
  });

  it("非字符串字段一律视为缺失（不再触发 .trim 崩页）", () => {
    const view = toContactView({
      name: { en: "Broken" },
      role: [1],
      email: 123,
      phone: null,
      title: false,
    });
    expect(view).toEqual({ name: "", role: "", email: "123", phone: "", raw: "" });
  });

  it("org / raw_text 兜底（旧 organization 字段已迁移清理）", () => {
    expect(toContactView({ org: "  Nepal Electricity Authority " }).name).toBe(
      "Nepal Electricity Authority"
    );
    expect(toContactView({ organization: "Acme" }).name).toBe("");
    expect(toContactView({ raw_text: "raw contact" }).raw).toBe("raw contact");
  });

  it("非对象/空值 → 空视图", () => {
    for (const value of [null, undefined, 42, true, [], ["a"]]) {
      expect(toContactView(value)).toEqual({ name: "", role: "", email: "", phone: "", raw: "" });
    }
  });

  it("JSON 字符串列 → 解析为数组；非法 JSON / 非数组 → 空数组", () => {
    expect(toContactViews('[{"name":"A","email":"a@x.com"}]')).toHaveLength(1);
    expect(toContactViews("{not json")).toEqual([]);
    expect(toContactViews('{"role":1}')).toEqual([]);
    expect(toContactViews({ role: 1 })).toEqual([]);
    expect(toContactViews(null)).toEqual([]);
  });

  it("去重：邮箱优先，其次电话 / 姓名 / 原文；空联系人丢弃", () => {
    const views = toContactViews([
      { email: "A@X.com", role: 1 },
      { email: "a@x.com" },
      { phone: "123" },
      { phone: "123", name: "Other" },
      { name: "Jane" },
      { name: "jane" },
      { source: 1 },
      "str-contact",
      "str-contact",
    ]);
    expect(views.map((v) => v.email || v.phone || v.name || v.raw)).toEqual([
      "A@X.com",
      "123",
      "Jane",
      "str-contact",
    ]);
  });

  it("幂等：适配层归一后的视图再次归一，原文联系人不会丢", () => {
    const once = toContactViews(["buyer@example.com"]);
    expect(once).toHaveLength(1);
    expect(toContactViews(once)).toEqual(once);
  });
});

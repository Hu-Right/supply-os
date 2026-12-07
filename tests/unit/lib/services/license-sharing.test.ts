import { describe, expect, it } from "vitest";
import { licenseBelongsToUser, normalizeOrgName, sameEntity } from "@/lib/services/license-sharing";

describe("license-sharing — 同主体判定", () => {
  it("双方注册号都有：必须一致，名称相同也不算", () => {
    expect(sameEntity({ name: "甲公司", regNo: "91330100MA00000001" }, { name: "甲公司", regNo: "91330100ma00000001" })).toBe(true);
    expect(sameEntity({ name: "甲公司", regNo: "91330100MA00000001" }, { name: "甲公司", regNo: "91330100MA00000002" })).toBe(false);
  });

  it("一方缺注册号：退回归一公司名（忽略空白/标点/大小写/全半角）", () => {
    expect(sameEntity({ name: "杭州中建工程技术有限公司" }, { name: "杭州中建工程技术有限公司", regNo: "X1" })).toBe(true);
    expect(sameEntity({ name: "ABC Co., Ltd." }, { name: "abc co ltd" })).toBe(true);
    expect(sameEntity({ name: "甲公司" }, { name: "乙公司" })).toBe(false);
  });

  it("两边都没有注册号且名字为空：判否", () => {
    expect(sameEntity({ name: "" }, { name: "" })).toBe(false);
    expect(sameEntity({}, {})).toBe(false);
  });
});

describe("license-sharing — 文件归属与名称归一", () => {
  it("执照文件名必须带当前账号 uid 前缀", () => {
    expect(licenseBelongsToUser("license_42_1794000000000.jpg", 42)).toBe(true);
    expect(licenseBelongsToUser("license_43_1794000000000.jpg", 42)).toBe(false);
    expect(licenseBelongsToUser("license_abc.jpg", 42)).toBe(false);
  });

  it("公司名归一：NFKC + 去标点符号空白 + 小写", () => {
    expect(normalizeOrgName("  云境（杭州）科技有限公司 ")).toBe("云境杭州科技有限公司");
    expect(normalizeOrgName("ＡＢＣ　Ｃｏ．，Ｌｔｄ")).toBe("abccoltd");
  });
});

/**
 * 国家入参校验（回归）
 *
 * 钉住 2026-12-05 的收口：国家筛选**只接受 ISO2 码**。
 *
 * 历史包袱：旧实现 `p.country.toUpperCase().slice(0, 2)` 拿前两位当国家码，
 * 把 "South Korea" 变成 "SO"（索马里）——线上实测 `?country=South Korea`
 * 返回 42 条索马里公告。随后补过「名字 → 码」的兼容层，现已随全链路改码一并删除。
 * 现在的行为是：带国家名的链接返回空结果，而不是被悄悄解析成某个国家。
 */
import { describe, expect, it } from "vitest";
import { resolveCountryCode } from "@/lib/services/notice-v2/unified-search";

describe("resolveCountryCode", () => {
  it("两位字母码透传并按大写入参归一", () => {
    expect(resolveCountryCode("KR")).toBe("KR");
    expect(resolveCountryCode("kr")).toBe("KR");
    expect(resolveCountryCode("de")).toBe("DE");
  });

  it("国家名一律不再解析（兼容层已删）", () => {
    // 旧实现会把这条变成 "SO" → 索马里
    expect(resolveCountryCode("South Korea")).toBeNull();
    expect(resolveCountryCode("韩国")).toBeNull();
    expect(resolveCountryCode("Germany")).toBeNull();
    expect(resolveCountryCode("Somalia")).toBeNull();
  });

  it("非法/空值返回 null，绝不猜", () => {
    expect(resolveCountryCode("")).toBeNull();
    expect(resolveCountryCode(null)).toBeNull();
    expect(resolveCountryCode(undefined)).toBeNull();
    expect(resolveCountryCode("KOR")).toBeNull();
    expect(resolveCountryCode("K")).toBeNull();
  });
});

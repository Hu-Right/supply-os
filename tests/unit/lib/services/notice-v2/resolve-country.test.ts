/**
 * 国家入参归一（回归）
 *
 * 钉住 2026-12-05 修的缺陷：原实现 `p.country.toUpperCase().slice(0, 2)`
 * 把 "South Korea" 变成 "SO"（索马里），线上实测 `?country=South Korea`
 * 返回 42 条索马里公告；中文名 "韩国" 取前两位仍是 "韩国"，匹配不到码 → 0 条。
 */
import { describe, expect, it } from "vitest";
import { resolveCountryCode } from "@/lib/services/notice-v2/unified-search";
import type { CountryAliasSnapshot } from "@/lib/services/country/alias-store";
import { normalizeCountryKey } from "@/lib/services/country/alias-store";

/** 造一个只含若干别名的快照（够跑解析即可） */
function snapshotOf(
  entries: Array<{ canonical: string; code: string | null; alias: string }>
): CountryAliasSnapshot {
  const byKey = new Map();
  for (const e of entries) {
    byKey.set(normalizeCountryKey(e.alias), {
      canonical: e.canonical,
      code: e.code,
      kind: "country" as const,
    });
  }
  return {
    byKey,
    formsByCanonical: new Map(),
    byCode: new Map(),
  } as unknown as CountryAliasSnapshot;
}

const SNAP = snapshotOf([
  { canonical: "South Korea", code: "KR", alias: "South Korea" },
  { canonical: "South Korea", code: "KR", alias: "韩国" },
  { canonical: "South Korea", code: "KR", alias: "Republic of Korea" },
  { canonical: "Somalia", code: "SO", alias: "Somalia" },
  { canonical: "Somalia", code: "SO", alias: "索马里" },
]);

describe("resolveCountryCode", () => {
  it("两位字母码直接透传（大写归一）", () => {
    expect(resolveCountryCode("KR", SNAP)).toBe("KR");
    expect(resolveCountryCode("kr", SNAP)).toBe("KR");
  });

  it("英文国名走别名表 —— 这正是原实现出错的那条", () => {
    // 旧实现给出 "SO"（索马里），当前必须给 KR
    expect(resolveCountryCode("South Korea", SNAP)).toBe("KR");
    expect(resolveCountryCode("Republic of Korea", SNAP)).toBe("KR");
  });

  it("中文国名也能解析（旧实现返回 0 条）", () => {
    expect(resolveCountryCode("韩国", SNAP)).toBe("KR");
    expect(resolveCountryCode("索马里", SNAP)).toBe("SO");
  });

  it("同名字段不被前两位误伤：Somalia 仍然是 SO", () => {
    expect(resolveCountryCode("Somalia", SNAP)).toBe("SO");
  });

  it("解析不了就返回 null，绝不拿前两个字母猜", () => {
    expect(resolveCountryCode("南朝鲜", SNAP)).toBeNull();
    expect(resolveCountryCode("Wakanda", SNAP)).toBeNull();
    expect(resolveCountryCode("", SNAP)).toBeNull();
    expect(resolveCountryCode(null, SNAP)).toBeNull();
  });

  it("快照未预热时仍能解析常见写法（接口层依赖这一点）", () => {
    // 快照为空时若直接放弃，API 会把所有国家名筛成 0 条（线上实测过）
    expect(resolveCountryCode("South Korea", null)).toBe("KR");
    expect(resolveCountryCode("Germany", null)).toBe("DE");
    expect(resolveCountryCode("韩国", null)).toBe("KR");
    expect(resolveCountryCode("KR", null)).toBe("KR");
  });
});

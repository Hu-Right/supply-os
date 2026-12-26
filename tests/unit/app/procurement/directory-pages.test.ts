/**
 * 品目 / 国别目录页的渲染约束。
 *
 * 构建机没有业务库；若页面在构建期把空数组当成功结果预渲染，
 * Next 会把「共 0 个」缓存下来，发布后整页空目录。这里钉住：
 * 1) 两页都按请求动态渲染；
 * 2) 不再有构建期返回空数组的分支，取数失败直接抛错。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PAGES = [
  ["品目目录", "src/app/(zh)/(public)/procurement/industries/page.tsx"],
  ["国别目录", "src/app/(zh)/(public)/procurement/countries/page.tsx"],
] as const;

describe.each(PAGES)("%s 不缓存构建期空态", (_label, relativePath) => {
  const source = readFileSync(path.join(process.cwd(), relativePath), "utf8");

  it("按请求动态渲染，不设置 ISR revalidate", () => {
    expect(source).toContain('export const dynamic = "force-dynamic";');
    expect(source).not.toMatch(/export\s+const\s+revalidate\s*=/);
  });

  it("不在构建期返回空数组，取数失败抛错而不是降级成空目录", () => {
    expect(source).not.toContain("phase-production-build");
    expect(source).not.toContain("return [];");
    expect(source).not.toMatch(/catch\s*\([^)]*\)\s*\{[\s\S]*?return \[\s*\];/);
    expect(source).toMatch(/catch\s*\([^)]*\)\s*\{[\s\S]*?throw\s+err/);
  });
});

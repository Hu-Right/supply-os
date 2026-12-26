/**
 * 公告公开摘要页的 ISR 注册约束。
 *
 * Next 16 的动态路由只有声明 generateStaticParams 才会注册为 ISR；
 * 此前缺这个导出，revalidate=3600 没有生效，线上每次请求都是
 * Cache-Control: private, no-store 的动态响应。这里钉住：
 * 1) 保留 revalidate=3600；
 * 2) 允许未在构建期列出的 id 在首次访问时生成；
 * 3) generateStaticParams 返回空数组（构建机无业务库，也不能预渲染全量公告）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  path.join(
    process.cwd(),
    "src/app/(zh)/(public)/procurement/notice/[id]/page.tsx",
  ),
  "utf8",
);

describe("公告公开摘要页 ISR 注册", () => {
  it("保留 3600 秒再验证并允许运行时生成未列出的 id", () => {
    expect(source).toContain("export const revalidate = 3600;");
    expect(source).toContain("export const dynamicParams = true;");
  });

  it("提供 generateStaticParams，且构建期不返回任何公告 id", () => {
    expect(source).toMatch(
      /export function generateStaticParams\(\): Array<\{ id: string \}> \{\s*return \[\];\s*\}/,
    );
  });

  it("沿用原摘要页模块清单，仅把展示数据对齐免费用户详情，不搬入详情页其他模块", () => {
    expect(source).toContain("loadPublicFreeNoticeView");
    expect(source).toContain("<NoticeBasicInfoCard");
    expect(source).toContain('title="公告概况"');
    expect(source).toContain("打开公告详情");
    expect(source).toContain("同国家/地区的其他公告");
    expect(source).toContain("该采购方的其他公告");
    expect(source).toContain("<Breadcrumb");
    expect(source).not.toContain("<PublicFreeNoticeDetail");
    expect(source).not.toContain("<QualificationTab");
    expect(source).not.toContain("<SimilarTab");
    expect(source).not.toContain("<NoticeDetail ");
  });

  it("页面容器宽度与详情页一致（1200px），不再使用更窄的 max-w-4xl", () => {
    expect(source).toContain('className="mx-auto max-w-[1200px] space-y-4 py-4"');
    expect(source).not.toContain("mx-auto max-w-4xl");
  });
});

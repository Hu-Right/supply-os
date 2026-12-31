/**
 * sitemap 分片探测回归
 *
 * 钉住「索引只声明磁盘上真实存在的分片」这条约束。
 *
 * 背景：线上曾出现 `/sitemap-index.xml` 声明 8 片、实际只有 4 片的错位
 * （manifest 缺失 → 回退硬编码常量）。爬虫抓不存在的分片会触发深 OFFSET
 * 实时渲染（20–55 s）并超时，白烧抓取预算。
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET } from "@/app/sitemap-index.xml/route";
import { countExistingNoticeShards } from "@/lib/services/seo/sitemap-snapshot";

let dir: string;
const originalDir = process.env.SEO_SITEMAP_DIR;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sitemap-shards-"));
  process.env.SEO_SITEMAP_DIR = dir;
});

afterEach(async () => {
  if (originalDir === undefined) delete process.env.SEO_SITEMAP_DIR;
  else process.env.SEO_SITEMAP_DIR = originalDir;
  await rm(dir, { recursive: true, force: true });
});

describe("countExistingNoticeShards", () => {
  it("空目录返回 0 —— 不是硬编码的 8", async () => {
    expect(await countExistingNoticeShards()).toBe(0);
  });

  it("0..3 连续存在时返回 4，忽略越界残留的 7.xml", async () => {
    for (const id of [0, 1, 2, 3, 7]) {
      await writeFile(path.join(dir, `${id}.xml`), "<urlset/>", "utf8");
    }
    expect(await countExistingNoticeShards()).toBe(4);
  });

  it("中间缺片时在断点处截断", async () => {
    for (const id of [0, 2]) {
      await writeFile(path.join(dir, `${id}.xml`), "<urlset/>", "utf8");
    }
    expect(await countExistingNoticeShards()).toBe(1);
  });

  it("目录不存在时返回 0 而非抛错", async () => {
    process.env.SEO_SITEMAP_DIR = path.join(dir, "not-created-yet");
    expect(await countExistingNoticeShards()).toBe(0);
  });
});

/** 从索引 XML 里抽出公告分片序号（不含 pages.xml）：notices.xml = 0，notices-N.xml = N */
function noticeShardIds(xml: string): string[] {
  return [...xml.matchAll(/\/sitemap\/notices(?:-(\d+))?\.xml/g)].map((m) => m[1] ?? "0");
}

describe("/sitemap-index.xml 路由", () => {
  it("没有快照时只提交 pages.xml，不声明任何公告分片", async () => {
    const xml = await (await GET()).text();
    expect(xml).toContain(`<sitemap><loc>`);
    expect(xml).toContain("/sitemap/pages.xml");
    expect(xml).not.toContain("/sitemap/static.xml");
    expect(noticeShardIds(xml)).toEqual([]);
  });

  it("磁盘有 0..3 片时恰好声明 4 片；无 manifest 则不带 lastmod", async () => {
    for (const id of [0, 1, 2, 3]) {
      await writeFile(path.join(dir, `${id}.xml`), "<urlset/>", "utf8");
    }
    const xml = await (await GET()).text();
    expect(noticeShardIds(xml)).toEqual(["0", "1", "2", "3"]);
    expect(xml).toContain("/sitemap/pages.xml");
    // 分片 0 用裸 notices.xml；其余用 notices-N.xml
    expect(xml).toContain("/sitemap/notices.xml");
    expect(xml).toContain("/sitemap/notices-1.xml");
    // lastmod 来自 manifest.generatedAt；manifest 缺失时不臆造时间戳
    expect(xml).not.toContain("<lastmod>");
  });

  it("manifest 声称 8 片但磁盘只有 4 片时取小 —— 绝不声明死亡分片", async () => {
    for (const id of [0, 1, 2, 3]) {
      await writeFile(path.join(dir, `${id}.xml`), "<urlset/>", "utf8");
    }
    await writeFile(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        generatedAt: "2026-12-01T00:00:00.000Z",
        digest: "x",
        shardSize: 50000,
        noticeShards: 8,
        counts: [1, 1, 1, 1, 0, 0, 0, 0],
        total: 4,
      }),
      "utf8"
    );
    const xml = await (await GET()).text();
    expect(noticeShardIds(xml)).toEqual(["0", "1", "2", "3"]);
    expect(xml).toContain("<lastmod>2026-12-01T00:00:00.000Z</lastmod>");
    // pages.xml 没有可信文件更新时间，不套用公告 manifest 的时间
    expect(xml).not.toMatch(/\/sitemap\/pages\.xml<\/loc><lastmod>/);
  });
});

/**
 * sitemap 公告选取口径回归
 *
 * 2026-12-31 起：只提交「抽取确认的商机」（is_opportunity=1 AND active_extract_id IS NOT NULL），
 * 而且不再按国家配额截取（取代 ADR-0027 的配额部分，见 ADR-0088）。
 *
 * 另外钉住切片的纯函数边界（5 万/片，空集合不产生分片）与 lastmod 口径。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  NOTICE_LASTMOD_EXPR,
  noticeLastmodExpr,
  SITEMAP_NOTICE_WHERE,
} from "@/lib/services/seo/indexable";
import { splitIntoShards } from "@/lib/services/seo/sitemap-snapshot";

const snapshotSource = readFileSync(
  path.resolve(process.cwd(), "src/lib/services/seo/sitemap-snapshot.ts"),
  "utf8",
);

describe("sitemap 公告只提交抽取确认的商机", () => {
  it("WHERE 同时要求商机标记、抽取确认与内容门槛", () => {
    expect(SITEMAP_NOTICE_WHERE).toContain("n.is_opportunity = 1");
    expect(SITEMAP_NOTICE_WHERE).toContain("n.active_extract_id IS NOT NULL");
    expect(SITEMAP_NOTICE_WHERE).toContain("n.lifecycle = 1");
    expect(SITEMAP_NOTICE_WHERE).toContain("n.country_code IS NOT NULL");
    expect(SITEMAP_NOTICE_WHERE).toContain("CHAR_LENGTH");
  });

  it("不再有按国家配额的截取（无 ROW_NUMBER / 配额参数）", () => {
    expect(snapshotSource).not.toContain("ROW_NUMBER()");
    expect(snapshotSource).not.toContain("SEO_SITEMAP_PER_COUNTRY");
    expect(snapshotSource).not.toContain("SITEMAP_RANK_ORDER");
    expect(snapshotSource).not.toContain("perCountryLimit");
  });

  it("选出后直接按 id 倒序输出，不抛窗口函数语法风险", () => {
    expect(snapshotSource).toContain("ORDER BY n.id DESC");
    expect(SITEMAP_NOTICE_WHERE.startsWith("(")).toBe(true);
    expect(SITEMAP_NOTICE_WHERE.endsWith(")")).toBe(true);
  });
});

describe("splitIntoShards", () => {
  const entry = (i: number) => ({ loc: `https://osneosmart.com/procurement/notice/${i}` });

  it("空集合不产生分片", () => {
    expect(splitIntoShards([])).toEqual([]);
  });

  it("不足一片时只有一片", () => {
    const shards = splitIntoShards([entry(1), entry(2)], 50_000);
    expect(shards).toHaveLength(1);
    expect(shards[0]).toHaveLength(2);
  });

  it("超过一片时按上限均分且不丢条目", () => {
    const entries = Array.from({ length: 7 }, (_, i) => entry(i));
    const shards = splitIntoShards(entries, 3);
    expect(shards).toHaveLength(3);
    expect(shards.map((s) => s.length)).toEqual([3, 3, 1]);
    expect(shards.flat()).toEqual(entries);
  });
});

describe("公告 lastmod 使用内容时间而不是抓取水位", () => {
  it("不读取 last_fetched_at；使用首次入库、有效源站修改时间和已应用变更", () => {
    expect(NOTICE_LASTMOD_EXPR).not.toContain("last_fetched_at");
    expect(NOTICE_LASTMOD_EXPR).toContain("first_fetched_at");
    expect(NOTICE_LASTMOD_EXPR).toContain("source_updated_at");
    expect(NOTICE_LASTMOD_EXPR).toContain("notice_revision");
    expect(NOTICE_LASTMOD_EXPR).toContain("UNIX_TIMESTAMP()");
  });

  it("派生表别名版使用传入别名，并拒绝非法 SQL 别名", () => {
    const sql = noticeLastmodExpr("t");
    expect(sql).toContain("t.first_fetched_at");
    expect(sql).toContain("t.source_updated_at");
    expect(sql).not.toContain("n.first_fetched_at");
    expect(() => noticeLastmodExpr("t; DROP TABLE notice")).toThrow("invalid SQL alias");
  });
});

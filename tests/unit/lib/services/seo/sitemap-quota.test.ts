/**
 * sitemap 按国家配额：可测部分的回归
 *
 * 钉住三件事：
 * 1. `SEO_SITEMAP_PER_COUNTRY` 的解析（非法值回落、上限截断）；
 * 2. 切片数量与顺序（5 万/片，空集合不产生分片）；
 * 3. 排序口径字符串不含外层括号——MySQL 的
 *    `ROW_NUMBER() OVER (ORDER BY (a DESC, b DESC))` 是语法错误，
 *    曾经踩过一次。
 */
import { describe, expect, it } from "vitest";
import {
  resolveSitemapPerCountryLimit,
  SITEMAP_PER_COUNTRY_LIMIT_DEFAULT,
  SITEMAP_RANK_ORDER,
  NOTICE_LASTMOD_EXPR,
  noticeLastmodExpr,
} from "@/lib/services/seo/indexable";
import { splitIntoShards } from "@/lib/services/seo/sitemap-snapshot";

describe("resolveSitemapPerCountryLimit", () => {
  it("未配置时用默认值", () => {
    expect(resolveSitemapPerCountryLimit(undefined)).toBe(SITEMAP_PER_COUNTRY_LIMIT_DEFAULT);
    expect(SITEMAP_PER_COUNTRY_LIMIT_DEFAULT).toBe(30);
  });

  it("非法值回落默认，不抛错", () => {
    expect(resolveSitemapPerCountryLimit("")).toBe(SITEMAP_PER_COUNTRY_LIMIT_DEFAULT);
    expect(resolveSitemapPerCountryLimit("abc")).toBe(SITEMAP_PER_COUNTRY_LIMIT_DEFAULT);
    expect(resolveSitemapPerCountryLimit("0")).toBe(SITEMAP_PER_COUNTRY_LIMIT_DEFAULT);
    expect(resolveSitemapPerCountryLimit("-5")).toBe(SITEMAP_PER_COUNTRY_LIMIT_DEFAULT);
  });

  it("正常值取整，超上限截断到 500", () => {
    expect(resolveSitemapPerCountryLimit("50")).toBe(50);
    expect(resolveSitemapPerCountryLimit("30.9")).toBe(30);
    expect(resolveSitemapPerCountryLimit("9999")).toBe(500);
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

describe("SITEMAP_RANK_ORDER", () => {
  it("不是整体包裹形态（`ORDER BY ((a DESC, b DESC))` 是 MySQL 语法错误）", () => {
    expect(SITEMAP_RANK_ORDER.startsWith("((")).toBe(false);
    expect(SITEMAP_RANK_ORDER.endsWith("))")).toBe(false);
  });

  it("三个排序项各自带 DESC", () => {
    expect(SITEMAP_RANK_ORDER.match(/DESC/g)).toHaveLength(3);
  });

  it("含预算优先、正文长度、id 兜底三级排序", () => {
    expect(SITEMAP_RANK_ORDER).toContain("amount_value");
    expect(SITEMAP_RANK_ORDER).toContain("CHAR_LENGTH");
    expect(SITEMAP_RANK_ORDER).toContain("n.id DESC");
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

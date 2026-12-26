/**
 * 首页热门「品目」聚合 — 必须按骨架大类聚合（Task 14）
 *
 * 为什么这条必须改：旧实现读的是旧品目字典表的 level=1 行（A..J 十个
 * 字母容器）配上宽表 `precise_level1`，而界面文案与点进去的筛选都是 32 品目大类 ——
 * 首页写着「品目」，数据却是旧容器，两个口径差了 3.2 倍粒度（一个容器最多跨 14 个大类）。
 * 同类问题在行业墙那一批已经实测过：同容器不同大类的两个用户可见内容完全一样。
 *
 * 钉住三件事：
 * 1. SQL 不再出现旧字典与 precise_levelN，也不再读 group_code（2026-10-15 G 码退役，
 *    大类身份 = L1 树码本身，展示名 = 树名 name_zh）；
 * 2. 2026-12-03 切新主表：计数改读公告品目码子表（2026-12-22 起为 notice_ugt_label，一码一行），
 *    `JOIN c.code = b.code` 即包含关系，不读 notice_public.backbone_path；
 * 3. 响应形状只剩前端真消费的字段：{code(L1 树码), nameZh(树名), count}。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { LEGACY_DICT_TABLE } from "../../../../helpers/legacy-targets";

vi.mock("@/lib/services/notice-search/countries", () => ({
  getNoticeCountries: vi.fn(async () => [{ country: "CN", count: 5 }]),
}));

import {
  getHotTopics,
  getCachedIndustryGroups,
  clearHotTopicsCache,
  HOT_TOP_GROUPS_SQL,
} from "@/lib/services/notice-search/hot-topics";
import type { Pool } from "mysql2/promise";

const L1_ROWS = [
  { code: "UGT-01", name_zh: "建筑施工与运维服务", cnt: 49236 },
  { code: "UGT-02", name_zh: "加工制造与代工服务", cnt: 38832 },
];

const pool = {
  query: vi.fn(async () => [L1_ROWS]),
} as unknown as Pool;

beforeEach(() => {
  clearHotTopicsCache();
  (pool.query as ReturnType<typeof vi.fn>).mockClear();
});

describe("热门品目按骨架 L1 聚合", () => {
  it("SQL 读 notice_ugt_label（L1）与骨架 L1 行，不读旧字典/precise_levelN/group_code", () => {
    expect(HOT_TOP_GROUPS_SQL).toContain("commodity_backbone");
    expect(HOT_TOP_GROUPS_SQL).toMatch(/b\.level = 1/);
    expect(HOT_TOP_GROUPS_SQL).toContain("notice_ugt_label");
    expect(HOT_TOP_GROUPS_SQL).toContain("c.code = b.code");
    expect(HOT_TOP_GROUPS_SQL).toContain("name_zh");
    expect(HOT_TOP_GROUPS_SQL).not.toContain("backbone_path");
    expect(HOT_TOP_GROUPS_SQL).not.toContain("group_code");
    expect(HOT_TOP_GROUPS_SQL).not.toContain(LEGACY_DICT_TABLE);
    expect(HOT_TOP_GROUPS_SQL).not.toMatch(/_level[1-5]\b|level[1-5]_id/);
  });

  it("计数是包含关系，不是链顶（一码一行，按 code 等值 join）", () => {
    expect(HOT_TOP_GROUPS_SQL).toContain("JOIN notice_ugt_label c ON c.code = b.code AND c.level = 1 AND c.is_primary = 1");
    expect(HOT_TOP_GROUPS_SQL).not.toMatch(/SUBSTRING_INDEX/);
    expect(HOT_TOP_GROUPS_SQL).not.toContain("notice_public");
  });

  it("有效公告谓词保持字面内联，并与公开搜索索引准入一样排除定向公告", () => {
    expect(HOT_TOP_GROUPS_SQL).toContain("(n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())");
    expect(HOT_TOP_GROUPS_SQL).toContain("n.lifecycle = 1");
    expect(HOT_TOP_GROUPS_SQL).toContain("n.visibility = 1");
  });

  it("响应只给 {code, nameZh, count}：L1 树码即大类身份，树名即展示名（G 码退役后唯一口径）", async () => {
    const data = await getHotTopics(pool);
    expect(data.countries).toEqual([{ country: "CN", count: 5 }]);
    expect(data.industries).toEqual([
      { code: "UGT-01", nameZh: "建筑施工与运维服务", count: 49236 },
      { code: "UGT-02", nameZh: "加工制造与代工服务", count: 38832 },
    ]);
    expect(Object.keys(data).sort()).toEqual(["countries", "industries"]);
    // 一条聚合 SQL（旧的 level=2 码 TOP8 已删）
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it("品目目录一次取全 32 类并缓存，热门列表只取缓存中的前 8 类", async () => {
    const allGroups = Array.from({ length: 32 }, (_, i) => ({
      code: `UGT-${String(i + 1).padStart(2, "0")}`,
      name_zh: `品目${i + 1}`,
      cnt: 1000 - i,
    }));
    (pool.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce([allGroups]);

    const directory = await getCachedIndustryGroups(pool);
    expect(directory).toHaveLength(32);
    expect(directory[0]).toEqual({ code: "UGT-01", nameZh: "品目1", count: 1000 });
    expect(await getCachedIndustryGroups(pool)).toBe(directory);
    expect(pool.query).toHaveBeenCalledTimes(1);

    const hot = await getHotTopics(pool);
    expect(hot.industries).toEqual(directory.slice(0, 8));
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it("品目目录查询失败不写缓存，下一次请求会重试而不是把失败缓存成空目录", async () => {
    const query = pool.query as ReturnType<typeof vi.fn>;
    query.mockRejectedValueOnce(new Error("db down"));

    await expect(getCachedIndustryGroups(pool)).rejects.toThrow("db down");
    const retry = await getCachedIndustryGroups(pool);
    expect(retry).toHaveLength(2);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

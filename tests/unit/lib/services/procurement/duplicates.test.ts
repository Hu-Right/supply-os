import { describe, expect, it, vi } from "vitest";
import type { PoolConnection } from "mysql2/promise";
import { findActiveDuplicate } from "@/lib/services/procurement/duplicates";

describe("findActiveDuplicate 多品类回退", () => {
  it("有主品目时仍按主品目查重", async () => {
    const query = vi.fn().mockResolvedValue([[]]);
    await findActiveDuplicate(
      { query } as unknown as PoolConnection,
      { buyerId: 1, ugtCode: "UGT-1", quoteDeadlineAt: 100, titleZh: "标题" },
      2,
    );
    expect(String(query.mock.calls[0]?.[0])).toContain("ugt_code = UPPER(TRIM(?))");
    expect(query.mock.calls[0]?.[1]).toEqual([1, "UGT-1", 100, 2]);
  });

  it("没有项目级主品目时按同主体同标题同截止时间回退", async () => {
    const query = vi.fn().mockResolvedValue([[]]);
    await findActiveDuplicate(
      { query } as unknown as PoolConnection,
      { buyerId: 1, ugtCode: "", quoteDeadlineAt: 100, titleZh: "刚果农业机械设备采购" },
      2,
    );
    expect(String(query.mock.calls[0]?.[0])).toContain("title_zh = TRIM(?)");
    expect(query.mock.calls[0]?.[1]).toEqual([1, "刚果农业机械设备采购", 100, 2]);
  });
});

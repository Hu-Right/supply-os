import { describe, expect, it } from "vitest";
import { findPublicDetail } from "@/lib/services/notice-public/read";
import { getNoticeDetailDto } from "@/lib/services/notice-v2/detail";

describe("平台 RFQ notice 草稿不进入公开读取", () => {
  it("findPublicDetail 对 entry_source=2、rfq_status=1 返回 null", async () => {
    const pool = {
      query: async () => [[{ id: 5, entry_source: 2, rfq_status: 1 }], []],
    };
    expect(await findPublicDetail(pool as never, 5)).toBeNull();
  });

  it("getNoticeDetailDto 对平台草稿返回 null", async () => {
    const pool = {
      query: async (sql: string) => {
        if (sql.includes("FROM notice n")) return [[{ id: 5, entrySource: 2, rfqStatus: 1 }], []];
        return [[], []];
      },
    };
    expect(await getNoticeDetailDto(pool as never, 5)).toBeNull();
  });
});

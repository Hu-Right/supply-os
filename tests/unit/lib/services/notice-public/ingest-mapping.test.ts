import { describe, it, expect, vi, afterEach } from "vitest";
import {
  noticeValues,
  NOTICE_INSERT_COLS,
  NOTICE_UPDATE_COLS,
  type PreparedNotice,
} from "@/lib/services/notice-public/ingest-mapping";

/**
 * 「今日新增」口径护栏（2026-12-09）
 *
 * /api/notices/stats 的 todayNew 直接 COUNT `notice.first_fetched_at`。
 * 三处写入方（本文件、procurement/projection.ts、采集器 data_collection/pipeline/projection.py）
 * 必须都写「入库时刻」。本文件是 supply-os 侧的守门人：
 * 谁把源站水位 / 发布时间写回 first_fetched_at，这里立刻失败。
 */
const NOW = 1_796_700_000; // 固定时钟，避免边界抖动

function prepared(patch: Record<string, unknown> = {}): PreparedNotice {
  const byCol = new Map<string, unknown>([
    ["notice_id", "T-1"],
    ["title", "测试公告"],
    ["updated_at", NOW - 86_400 * 30], // 源站 30 天前更新过
    ...Object.entries(patch),
  ]);
  return { oldId: 1, byCol };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("noticeValues — 首次入库口径", () => {
  it("first_fetched_at / last_fetched_at 写入库时刻，不写源站时间", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    const row = noticeValues(prepared(), 12);

    expect(row.first_fetched_at).toBe(NOW);
    expect(row.last_fetched_at).toBe(NOW);
    // 关键回归：源站时间绝不能落到 first_fetched_at（旧实现就是这里写错）
    expect(row.first_fetched_at).not.toBe(NOW - 86_400 * 30);
  });

  it("源站时间改记到 source_updated_at", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    const row = noticeValues(prepared(), 12);

    expect(row.source_updated_at).toBe(NOW - 86_400 * 30);
  });

  it("源站时间是脏值（YYYYMMDDHHMMSS 形态）时写 NULL，不写脏值", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    const row = noticeValues(prepared({ updated_at: 20_261_030_012_753 }), 12);

    expect(row.source_updated_at).toBeNull();
    expect(row.first_fetched_at).toBe(NOW); // 入库时刻不受脏值影响
  });

  it("源站时间缺失 / 超范围时写 NULL", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    expect(noticeValues(prepared({ updated_at: undefined }), 12).source_updated_at).toBeNull();
    expect(noticeValues(prepared({ updated_at: 4_102_444_801 }), 12).source_updated_at).toBeNull();
  });
});

describe("notice 列清单", () => {
  it("首次入库时刻只在 INSERT 列表里，更新列表不得覆盖", () => {
    expect(NOTICE_INSERT_COLS).toContain("first_fetched_at");
    expect(NOTICE_UPDATE_COLS).not.toContain("first_fetched_at");
  });

  it("source_updated_at 两边都要写（新增时落值、重抓时刷新）", () => {
    expect(NOTICE_INSERT_COLS).toContain("source_updated_at");
    expect(NOTICE_UPDATE_COLS).toContain("source_updated_at");
  });
});

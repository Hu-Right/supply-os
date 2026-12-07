/**
 * 首页快照服务（home-snapshot）回归测试
 *
 * 钉住两类契约：
 * 1) 装配关系：四个数字全部来自既有 service/repo，不新增 SQL 算法；
 *    countryCount 取 getNoticeStats 主国家口径；asOfISO 必须是合法时间。
 * 2) 直出韧性：取数失败时回退上一份成功快照（内存/落盘），只有完全没有历史快照
 *    才抛给页面调用方降级；缺 asOfISO 的旧文件视为损坏，不拿「没有时间的数字」充数。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Pool } from "mysql2/promise";

const mocks = vi.hoisted(() => ({
  getHomeNoticeStats: vi.fn(),
  getNoticeCountries: vi.fn(),
  getNoticeDailyNew: vi.fn(),
  countAll: vi.fn(),
  countApproved: vi.fn(),
}));

vi.mock("@/lib/services/notice-search", () => ({
  getHomeNoticeStats: mocks.getHomeNoticeStats,
  getNoticeCountries: mocks.getNoticeCountries,
  getNoticeDailyNew: mocks.getNoticeDailyNew,
  getHotTopics: vi.fn(),
}));
vi.mock("@/lib/db/context", () => ({
  getContext: () => ({
    supplier: {
      directoryRepo: { countAll: mocks.countAll, countApproved: mocks.countApproved },
    },
  }),
}));
vi.mock("@/lib/services/search-analytics", () => ({
  getHotSearches: vi.fn(),
  hotSearchHref: (term: string) => term,
}));
vi.mock("@/lib/services/notice-v2/home-columns", () => ({ getHomeNoticeColumn: vi.fn() }));
vi.mock("@/lib/services/suppliers-directory", () => ({ listSupplierDirectoryPage: vi.fn() }));

import {
  clearHomeSnapshotCache,
  getHomeSnapshot,
  readPersistedHomeSnapshot,
} from "@/lib/services/home-snapshot";

const pool = {} as Pool;
let dir = "";
let file = "";

const previousSnapshot = {
  noticeActive: 111,
  noticeTodayNew: 7,
  countryCount: 42,
  certifiedSupplierCount: 22,
  supplierTotal: 99,
  countries: [{ country: "DE", count: 3 }],
  asOfISO: "2026-12-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  clearHomeSnapshotCache();
  dir = mkdtempSync(path.join(tmpdir(), "home-snapshot-"));
  file = path.join(dir, "home-snapshot.json");
  process.env.HOME_SNAPSHOT_FILE = file;
  mocks.getHomeNoticeStats.mockResolvedValue({ active: 10233, countryCount: 189 });
  mocks.getNoticeCountries.mockResolvedValue([{ country: "CN", count: 5 }, { country: "US", count: 2 }]);
  mocks.getNoticeDailyNew.mockResolvedValue({ todayNew: 42, yesterdayNew: 30 });
  mocks.countAll.mockResolvedValue(102624);
  mocks.countApproved.mockResolvedValue(380);
});

afterEach(() => {
  delete process.env.HOME_SNAPSHOT_FILE;
  rmSync(dir, { recursive: true, force: true });
});

describe("getHomeSnapshot — 装配与落盘", () => {
  it("装配形状与 HomeStatsData 一致，各值取自单一口径 service", async () => {
    const snapshot = await getHomeSnapshot(pool);

    expect(snapshot).toMatchObject({
      noticeActive: 10233,
      noticeTodayNew: 42,
      countryCount: 189,
      certifiedSupplierCount: 380,
      supplierTotal: 102624,
      countries: [{ country: "CN", count: 5 }, { country: "US", count: 2 }],
    });
    // asOfISO 是「数据截至」与回退判断的唯一依据，必须是合法时间
    expect(Number.isFinite(new Date(snapshot.asOfISO).getTime())).toBe(true);
    // 数字墙供应商总数 = 全表口径 countAll；认证供应商 = countApproved，与 /api/suppliers/stats 同源
    expect(mocks.countAll).toHaveBeenCalledTimes(1);
    expect(mocks.countApproved).toHaveBeenCalledTimes(1);
    // 成功取数后落盘，供下次冷启动/超时回退
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ noticeActive: 10233 });
  });
});

describe("getHomeSnapshot — 失败回退", () => {
  it("取数失败：回退上一份落盘快照（保留旧的 asOfISO），不抛错", async () => {
    writeFileSync(file, JSON.stringify(previousSnapshot), "utf8");
    mocks.getNoticeDailyNew.mockRejectedValue(new Error("db down"));

    const snapshot = await getHomeSnapshot(pool);

    expect(snapshot.noticeActive).toBe(111);
    expect(snapshot.asOfISO).toBe(previousSnapshot.asOfISO);
    expect(snapshot.countries).toEqual([{ country: "DE", count: 3 }]);
  });

  it("没有任何历史快照时才整体抛错，留给页面调用方降级", async () => {
    mocks.getNoticeDailyNew.mockRejectedValue(new Error("db down"));

    await expect(getHomeSnapshot(pool)).rejects.toThrow("db down");
  });

  it("落盘文件损坏：不当成快照，继续抛原错误", async () => {
    writeFileSync(file, "{ not json", "utf8");
    mocks.getNoticeDailyNew.mockRejectedValue(new Error("db down"));

    expect(await readPersistedHomeSnapshot()).toBeNull();
    await expect(getHomeSnapshot(pool)).rejects.toThrow("db down");
  });

  it("缺 asOfISO 的旧格式快照一律视为损坏（不拿没有时间的数字充数）", async () => {
    const { asOfISO: _drop, ...legacy } = previousSnapshot;
    writeFileSync(file, JSON.stringify(legacy), "utf8");

    expect(await readPersistedHomeSnapshot()).toBeNull();
  });
});

/**
 * 公告详情侧「整块透出」出口的契约取证（命名红线② B/C 收敛）。
 *
 * 原 feedback 出口已随 user_reco_feedback / user_interest_codes / notice_interests 三表退役删除；
 * 这里保留收藏 toggle 的 wire 契约：返回类型必须是具名 `{ favorited: boolean }`，运行期键全 camelCase。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { poolStub } = vi.hoisted(() => ({
  poolStub: { query: vi.fn(), execute: vi.fn(), end: vi.fn() },
}));

vi.mock("@/lib/db/pool", () => ({ getPool: () => poolStub }));

vi.mock("@/lib/repos/notices/notice-favorite.repo", () => ({
  NoticeFavoriteRepo: class {
    async noticeExists() {
      return true;
    }
    async exists() {
      return false; // 未收藏 → 走 insert 分支
    }
    async insert() {
      return undefined;
    }
  },
}));

import { toggleNoticeFavorite } from "@/lib/services/notice-service";

/** 深扫键名：返回所有 snake_case 键（本域没有 JSON 列，嵌套也一并查） */
function snakeKeys(value: unknown, path = "$", acc: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((v, i) => snakeKeys(v, `${path}[${i}]`, acc));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(k)) acc.push(`${path}.${k}`);
      snakeKeys(v, `${path}.${k}`, acc);
    }
  }
  return acc;
}

describe("notices/[id]/favorite 的 wire 契约", () => {
  it("收藏 toggle 只出一个布尔键 favorited", async () => {
    const result: { favorited: boolean } = await toggleNoticeFavorite({ userId: 7, noticeId: 1 });
    expect(result).toEqual({ favorited: true });
    expect(snakeKeys(result)).toEqual([]);
  });
});

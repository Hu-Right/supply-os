/**
 * 服务表重建列归属合同（架构切换，2026-11-30）
 *
 * 钉住一件事：重建 upsert 的 ON DUPLICATE KEY UPDATE **不得覆盖应用直写的列**
 * （商机抽取的时间链/中文摘要、翻译作业的标题与英文列）。
 *
 * 为什么必须锁：这些列没有上游来源（时间链由抽取回填，翻译列由翻译作业直写）；
 * 而重建是全列覆盖，一旦它们出现在更新子句里，应用写进来的值每重建一次就被清空一次。
 * ODKU 只更新显式列出的列，所以「不在更新子句」=「保留应用写的值」。
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  APP_OWNED_ON_REBUILD,
  PUBLIC_COLS,
  buildPublicUpsertSql,
} from "@/lib/services/notice-public/build";

/** baseline 保留、但已停写所以不在 PUBLIC_COLS 的历史列（门禁 N2 的 RETIRED_COLS） */
const RETIRED_BASELINE_COLS = new Set(["incoterm", "payment_terms"]);

/** 把 upsert SQL 拆成「INSERT 部分」与「ODKU 部分」 */
function split(sql: string): { insertPart: string; updatePart: string } {
  const [insertPart = "", updatePart = ""] = sql.split("ON DUPLICATE KEY UPDATE");
  return { insertPart, updatePart };
}

describe("notice_public 重建列归属", () => {
  it("应用直写的列都不在 ODKU 更新列表", () => {
    const { updatePart } = split(buildPublicUpsertSql(2));
    for (const col of APP_OWNED_ON_REBUILD) {
      expect(updatePart, `ODKU 不应覆盖 ${col}`).not.toContain(`\`${col}\`=VALUES`);
    }
  });

  it("仍在 PUBLIC_COLS 里的应用直写列依旧参与 INSERT（新行要占位）", () => {
    const { insertPart } = split(buildPublicUpsertSql(2));
    for (const col of APP_OWNED_ON_REBUILD) {
      if (!(PUBLIC_COLS as readonly string[]).includes(col)) continue; // 退役列不在 INSERT 列清单
      expect(insertPart, `INSERT 应仍写 ${col}`).toContain(col);
    }
  });

  it("重建仍负责原文与归一列（不能因为排除应用列而漏写）", () => {
    const { updatePart } = split(buildPublicUpsertSql(1));
    for (const col of ["title", "description", "deadline_ts", "buyer_name", "estimated_value", "contacts", "industry"]) {
      expect(updatePart, `ODKU 应更新 ${col}`).toContain(`\`${col}\`=VALUES`);
    }
    // 主键不参与更新
    expect(updatePart).not.toContain("`notice_pk`=VALUES");
  });

  it("清单里的列必须是真实存在过的列（防手滑写错列名后静默失效）", () => {
    const known = new Set<string>([...(PUBLIC_COLS as readonly string[]), ...RETIRED_BASELINE_COLS]);
    for (const col of APP_OWNED_ON_REBUILD) {
      expect(known.has(col), `未知列 ${col}`).toBe(true);
    }
  });

  it("占位符数量 = 列数 × 行数", () => {
    const sql = buildPublicUpsertSql(3);
    const values = sql.slice(sql.indexOf("VALUES") + "VALUES".length, sql.indexOf("ON DUPLICATE"));
    expect((values.match(/\?/g) ?? []).length).toBe(PUBLIC_COLS.length * 3);
  });
});

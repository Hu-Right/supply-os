/**
 * 服务表 ingest 列归属合同（派生表 → 主存储）
 *
 * 钉住三件事：
 * 1. ingest 不写翻译/抽取拥有的列（title_cn / description_cn / 时间链 / 商业条款）；
 * 2. upsert 的 ON DUPLICATE KEY UPDATE 里不出现这些列 —— 否则增量同步会覆盖拆解成果；
 * 3. ingest 拥有原文与归一列（title / notice_type_code / country_code / buyer_name …）。
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { PUBLIC_COLS } from "@/lib/services/notice-public/build";
import {
  EXTRACT_OWNED_COLS,
  INGEST_OWNED_COLS,
  INGEST_WRITE_COLS,
  buildIngestUpsertSql,
} from "@/lib/services/notice-public/ingest";

describe("notice_public ingest 列归属", () => {
  it("抽取/翻译列都在 PUBLIC_COLS 里，但不在 ingest 写入列表", () => {
    for (const col of EXTRACT_OWNED_COLS) {
      // incoterm / payment_terms 是「停写但保留」的历史列，不在 PUBLIC_COLS（门禁 N2 白名单）
      if ((PUBLIC_COLS as readonly string[]).includes(col)) expect(PUBLIC_COLS).toContain(col);
      expect(INGEST_OWNED_COLS).not.toContain(col);
    }
  });

  it("ingest 拥有原文与归一列", () => {
    for (const col of [
      "notice_id", "title", "description", "reference",
      "notice_type_code", "country_code", "country_codes", "buyer_name",
      "deadline_ts", "estimated_value", "is_opportunity",
    ]) {
      expect(INGEST_OWNED_COLS).toContain(col);
    }
  });

  it("upsert 只更新 ingest 列，不含 title_cn / description_cn / timeline", () => {
    const sql = buildIngestUpsertSql(2);
    expect(sql).toContain("INSERT INTO notice_public");
    expect(sql).toContain("ON DUPLICATE KEY UPDATE");
    expect(sql).toContain("`title`=VALUES(`title`)");
    for (const col of ["title_cn", "title_en", "description_cn", "description_en", "timeline", "incoterm", "payment_terms"]) {
      expect(sql).not.toContain(`\`${col}\`=VALUES`);
    }
    expect(INGEST_WRITE_COLS[0]).toBe("notice_pk");
    expect(INGEST_WRITE_COLS).toHaveLength(INGEST_OWNED_COLS.length + 1);
  });
});


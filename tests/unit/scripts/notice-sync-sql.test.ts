/**
 * notice staging → cloud notice 的搬运构件。
 *
 * 最重要的不变量：本地 staging 里为 NULL/0 的下游列（翻译、抽取、买家、行业、商机）绝不能
 * 出现在 ON DUPLICATE KEY UPDATE 里，否则一次搬运会把云端下游成果清空；云端 notice_ugt_label
 * 的 model/llm/rejudge 行也不能被采集器重建删掉。
 */
import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ns = require("../../../scripts/tools/notice-sync-sql.cjs") as {
  NOTICE_COLUMNS: string[];
  DOWNSTREAM_PROTECTED_COLUMNS: string[];
  NOTICE_UPDATE_COLUMNS: string[];
  CHILD_TABLES: Array<{
    table: string;
    columns: string[];
    preserveDownstream: boolean;
  }>;
  COLLECTOR_LABEL_WHERE: string;
  isTransientError: (err: unknown) => boolean;
  quoteIdentifier: (name: string) => string;
  toBindValue: (value: unknown) => unknown;
  noticeInsertValues: (row: Record<string, unknown>) => unknown[];
  buildNoticeUpsertSql: (rowCount: number) => string;
  buildChildInsertSql: (
    config: { table: string; columns: string[]; preserveDownstream: boolean },
    rowCount: number,
  ) => string;
  buildChildDeleteSql: (
    config: { table: string; columns: string[]; preserveDownstream: boolean },
    cloudNoticeIds: number[],
  ) => string;
  remapChildRows: (
    config: { table: string; columns: string[]; preserveDownstream: boolean },
    localRows: Array<Record<string, unknown>>,
    localToCloudId: Map<number, number>,
  ) => unknown[][];
  actionForLocalRow: (
    localRow: { last_fetched_at?: unknown },
    existingRow: { last_fetched_at?: unknown } | null | undefined,
  ) => "insert" | "update" | "skip";
  noticeKey: (row: Record<string, unknown>) => string;
  isAfterCursor: (
    row: { last_fetched_at?: unknown; id: unknown },
    cursor: { lastFetchedAt: unknown; id: unknown } | null,
  ) => boolean;
};

const noticeDoc = () => ns.CHILD_TABLES.find((c) => c.table === "notice_doc")!;
const ugtLabel = () => ns.CHILD_TABLES.find((c) => c.table === "notice_ugt_label")!;
const externalCode = () => ns.CHILD_TABLES.find((c) => c.table === "notice_external_code")!;

describe("notice-sync 列所有权", () => {
  it("主表 49 个采集器列，33 个更新列", () => {
    expect(ns.NOTICE_COLUMNS).toHaveLength(49);
    expect(ns.NOTICE_UPDATE_COLUMNS).toHaveLength(33);
  });

  it("下游保护列 + 业务键 + first_fetched_at 不参与 UPDATE", () => {
    for (const col of [
      ...ns.DOWNSTREAM_PROTECTED_COLUMNS,
      "source_notice_id",
      "platform_id",
      "first_fetched_at",
    ]) {
      expect(ns.NOTICE_UPDATE_COLUMNS, col).not.toContain(col);
    }
    // 采集器自己的源侧列仍要更新
    expect(ns.NOTICE_UPDATE_COLUMNS).toEqual(
      expect.arrayContaining([
        "title_orig",
        "content_orig",
        "last_fetched_at",
        "deadline_at",
        "lifecycle",
        "contacts",
      ]),
    );
  });

  it("NOTICE_UPDATE_COLUMNS 恰好是 NOTICE_COLUMNS 去掉所有 KEEP 列", () => {
    const keep = new Set([
      "source_notice_id",
      "platform_id",
      "first_fetched_at",
      ...ns.DOWNSTREAM_PROTECTED_COLUMNS,
    ]);
    expect(ns.NOTICE_UPDATE_COLUMNS).toEqual(ns.NOTICE_COLUMNS.filter((c) => !keep.has(c)));
  });
});

describe("notice-sync SQL 构造", () => {
  it("主表 upsert：插入 49 列 + 多行占位符；UPDATE 段不含下游列", () => {
    const sql = ns.buildNoticeUpsertSql(2);
    expect(sql).toContain("INSERT INTO `notice`");
    expect(sql).toContain("ON DUPLICATE KEY UPDATE");
    const [insertPart, updatePart] = sql.split("ON DUPLICATE KEY UPDATE");
    expect((insertPart.match(/\?/g) ?? []).length).toBe(98);
    expect(updatePart).toContain("`title_orig` = VALUES(`title_orig`)");
    expect(updatePart).toContain("`last_fetched_at` = VALUES(`last_fetched_at`)");
    for (const protectedCol of ["title_zh", "content_zh", "buyer_id", "industry_code", "active_extract_id"]) {
      expect(updatePart).not.toContain(`\`${protectedCol}\` = VALUES`);
    }
    expect(updatePart).not.toContain("`first_fetched_at` = VALUES");
    expect(updatePart).not.toContain("`platform_id` = VALUES");
    expect(updatePart).not.toContain("`source_notice_id` = VALUES");
  });

  it("普通子表用 INSERT；notice_ugt_label 用 INSERT IGNORE 保留下游同码行", () => {
    const docSql = ns.buildChildInsertSql(noticeDoc(), 2);
    expect(docSql).toMatch(/^INSERT INTO `notice_doc`/);
    expect(docSql).toContain("`notice_id`");
    expect((docSql.match(/\?/g) ?? []).length).toBe(2 * (1 + noticeDoc().columns.length));
    expect(ns.buildChildInsertSql(ugtLabel(), 1)).toMatch(/^INSERT IGNORE INTO `notice_ugt_label`/);
    expect(ugtLabel().columns).toEqual(["code", "level", "confidence", "method", "is_primary"]);
  });

  it("子表删除：notice_ugt_label 只删采集器 ext_map/source 行，其余整条删除", () => {
    const labelSql = ns.buildChildDeleteSql(ugtLabel(), [11, 22]);
    expect(labelSql).toContain("WHERE notice_id IN (?, ?)");
    expect(labelSql).toContain(ns.COLLECTOR_LABEL_WHERE);
    expect(labelSql).toContain("method IN ('ext_map', 'source')");
    const docSql = ns.buildChildDeleteSql(noticeDoc(), [11, 22]);
    expect(docSql).toBe("DELETE FROM `notice_doc` WHERE notice_id IN (?, ?)");
    expect(docSql).not.toContain("source");
  });

  it("notice_external_code 只搬运源站事实列（不再复制已删的映射结果冗余列）", () => {
    expect(externalCode().columns).toEqual(["code_system", "external_code", "created_at"]);
    expect(externalCode().preserveDownstream).toBe(false);
    expect(externalCode().columns).not.toContain("ugt_code");
    expect(externalCode().columns).not.toContain("confidence");
    expect(externalCode().columns).not.toContain("mapping_version");
  });

  it("notice_winner 属于采集器子表：普通先删后插，notice_id 映射到云端 id", () => {
    const winner = ns.CHILD_TABLES.find((c) => c.table === "notice_winner");
    expect(winner).toBeTruthy();
    expect(winner!.columns).toEqual([
      "position",
      "winner_name",
      "entity_id",
      "entity_scheme",
      "country_code",
      "amount_value",
      "amount_currency",
      "source_field",
      "created_at",
    ]);
    expect(ns.CHILD_TABLES.map((c) => c.table)).toEqual(
      expect.arrayContaining(["notice_winner"]),
    );
    expect(winner!.preserveDownstream).toBe(false);
    expect(ns.buildChildInsertSql(winner!, 1)).toContain("INSERT INTO `notice_winner`");
    expect(ns.buildChildDeleteSql(winner!, [501])).toBe(
      "DELETE FROM `notice_winner` WHERE notice_id IN (?)",
    );
    const out = ns.remapChildRows(
      winner!,
      [{ notice_id: 10, position: 1, winner_name: "ACME", created_at: "2026-12-18 10:00:00" }],
      new Map([[10, 501]]),
    );
    expect(out[0][0]).toBe(501);
    expect(out[0][1]).toBe(1);
    expect(out[0][2]).toBe("ACME");
  });

  it("本地 notice_id 映射成云端 id 后才写子表；缺映射的行丢弃", () => {
    const config = noticeDoc();
    const localRows = [
      { notice_id: 10, seq: 1, name: "a.pdf" },
      { notice_id: 99, seq: 1, name: "orphan.pdf" },
    ];
    const out = ns.remapChildRows(config, localRows, new Map([[10, 501]]));
    expect(out).toHaveLength(1);
    expect(out[0][0]).toBe(501);
    expect(out[0][1]).toBe(1);
    expect(out[0][3]).toBe("a.pdf"); // notice_id, seq, kind, name
    expect(out[0]).toHaveLength(1 + config.columns.length);
  });

  it("JSON 对象转绑定字符串；null 保持 NULL", () => {
    expect(ns.toBindValue({ a: 1 })).toBe('{"a":1}');
    expect(ns.toBindValue([1, 2])).toBe("[1,2]");
    expect(ns.toBindValue(null)).toBeNull();
    const row: Record<string, unknown> = { contacts: [{ email: "a@b.c" }] };
    const values = ns.noticeInsertValues(row);
    expect(values).toHaveLength(49);
    expect(values[ns.NOTICE_COLUMNS.indexOf("contacts")]).toBe('[{"email":"a@b.c"}]');
  });
});

describe("notice-sync 增量判断", () => {
  it("云端没有唯一键 → insert", () => {
    expect(ns.actionForLocalRow({ last_fetched_at: 100 }, null)).toBe("insert");
  });
  it("云端时间相等 → 已同步，skip", () => {
    expect(ns.actionForLocalRow({ last_fetched_at: 100 }, { last_fetched_at: 100 })).toBe("skip");
  });
  it("云端更新（时间更大）→ skip，不倒灌旧版本", () => {
    expect(ns.actionForLocalRow({ last_fetched_at: 100 }, { last_fetched_at: 101 })).toBe("skip");
  });
  it("本地更新 → update", () => {
    expect(ns.actionForLocalRow({ last_fetched_at: 102 }, { last_fetched_at: 100 })).toBe("update");
    // mysql2 bigNumberStrings 下可能是字符串
    expect(ns.actionForLocalRow({ last_fetched_at: "102" }, { last_fetched_at: "100" })).toBe("update");
  });

  it("keyset 游标：时间升序、同时间按 id 升序", () => {
    const cursor = { lastFetchedAt: 100, id: 5 };
    expect(ns.isAfterCursor({ last_fetched_at: 100, id: 6 }, cursor)).toBe(true);
    expect(ns.isAfterCursor({ last_fetched_at: 100, id: 5 }, cursor)).toBe(false);
    expect(ns.isAfterCursor({ last_fetched_at: 99, id: 999 }, cursor)).toBe(false);
    expect(ns.isAfterCursor({ last_fetched_at: 101, id: 1 }, cursor)).toBe(true);
  });

  it("自然键 = platform_id + source_notice_id（不含本地自增 id）", () => {
    expect(ns.noticeKey({ id: 1, platform_id: 17, source_notice_id: "ABC" })).toBe(
      ns.noticeKey({ id: 999, platform_id: 17, source_notice_id: "ABC" }),
    );
    expect(ns.noticeKey({ platform_id: 17, source_notice_id: "ABC" })).not.toBe(
      ns.noticeKey({ platform_id: 18, source_notice_id: "ABC" }),
    );
  });

  it("瞬时错误白名单只认锁等待/死锁/断连，不吞正常数据错误", () => {
    expect(ns.isTransientError({ code: "ER_LOCK_WAIT_TIMEOUT" })).toBe(true);
    expect(ns.isTransientError({ code: "ER_LOCK_DEADLOCK" })).toBe(true);
    expect(ns.isTransientError({ errno: 2013 })).toBe(true);
    expect(ns.isTransientError({ code: "ER_DUP_ENTRY" })).toBe(false);
    expect(ns.isTransientError(new Error("bad sql"))).toBe(false);
  });
});

/**
 * Meili 文档构建 — 新主表 notice 口径（2026-12-03）
 *
 * 钉住：
 * 1. 文档字段用新主表名（title_orig/title_zh/title_en/procurement_type/
 *    deadline_at/buyer_name_raw/item_codes），不再出现服务表旧名；
 * 2. `deadline_at` 文档内用 0 表示无截止，`has_deadline` 只服务排序；
 * 3. `item_codes` 来自 notice_ugt_label（L1 主标签 + 深码），支持数组/JSON 串；
 * 4. 索引 settings 的 filterable/searchable/sortable 与文档字段对齐。
 */
import { describe, it, expect } from "vitest";
import type { RowDataPacket } from "mysql2/promise";
import { buildSyncDocFromNotice, NOTICE_SYNC_SQL } from "@/lib/services/meilisearch/sync";
import { buildNoticeIndexSettings } from "@/lib/services/meilisearch/client";

const doc = (over: Record<string, unknown>) =>
  buildSyncDocFromNotice({ id: 1, source_notice_id: "X", ...over } as unknown as RowDataPacket);

describe("meili 文档新 notice 口径", () => {
  it("字段名 = 新主表名，旧服务表别名一个不留", () => {
    const d = doc({ title_orig: "Title", title_zh: "标题", deadline_at: 1790000000 });
    expect(d.title_orig).toBe("Title");
    expect(d.title_zh).toBe("标题");
    expect(d.deadline_at).toBe(1790000000);
    for (const legacy of ["title", "title_cn", "description", "description_cn", "deadline_ts", "notice_type_code", "buyer_name", "buyer_name_cn", "backbone_node"]) {
      expect(d).not.toHaveProperty(legacy);
    }
  });

  it("无截止：deadline_at=0、has_deadline=0", () => {
    const d = doc({ deadline_at: null });
    expect(d.deadline_at).toBe(0);
    expect(d.has_deadline).toBe(0);
  });

  it("country_codes 支持 JSON 数组与逗号串", () => {
    expect(doc({ country_codes: ["BR", "AR"] }).country_codes).toEqual(["BR", "AR"]);
    expect(doc({ country_codes: '["BR","AR"]' }).country_codes).toEqual(["BR", "AR"]);
  });

  it("item_codes 支持 JSON 数组与 JSON 串", () => {
    expect(doc({ item_codes: ["UGT-07", "UGT-0702"] }).item_codes).toEqual(["UGT-07", "UGT-0702"]);
    expect(doc({ item_codes: '["UGT-07","UGT-0702"]' }).item_codes).toEqual(["UGT-07", "UGT-0702"]);
    expect(doc({ item_codes: null }).item_codes).toEqual([]);
  });

  it("NOTICE_SYNC_SQL 只从 notice_ugt_label 取 item_codes：L1 主标签 + 深码（level>=2）", () => {
    expect(NOTICE_SYNC_SQL).toContain("FROM notice_ugt_label c");
    expect(NOTICE_SYNC_SQL).not.toContain("notice_item_code");
    expect(NOTICE_SYNC_SQL).not.toContain("JSON_MERGE_PRESERVE");
    expect(NOTICE_SYNC_SQL).toMatch(/c\.level = 1 AND c\.is_primary = 1/);
    expect(NOTICE_SYNC_SQL).toContain("OR c.level >= 2");
  });

  it("索引 settings 与文档字段对齐", () => {
    const s = buildNoticeIndexSettings();
    const filt = s.filterableAttributes ?? [];
    for (const f of ["country_code", "country_codes", "procurement_type", "deadline_at", "has_deadline", "lifecycle", "is_opportunity", "amount_value", "item_codes", "platform_id"]) {
      expect(filt).toContain(f);
    }
    // 买家只做关键词搜索，不做筛选项
    expect(filt).not.toContain("buyer_name_raw");
    expect(filt).not.toContain("buyer_name_zh");
    for (const legacy of ["country", "agency", "notice_type_code", "deadline_ts", "estimated_value", "backbone_node"]) {
      expect(filt).not.toContain(legacy);
    }
    const searchable = s.searchableAttributes ?? [];
    for (const f of ["title_orig", "title_zh", "title_en", "buyer_name_raw", "buyer_name_zh"]) {
      expect(searchable).toContain(f);
    }
    // 正文与结构化拆解内容不参与全文搜索
    for (const f of ["content_orig", "content_zh", "content_en"]) {
      expect(searchable).not.toContain(f);
    }
    // 编号搜索只认站内主键 notice.id（主键点查，不进全文索引）；
    // 源站编号/采购方参考号退出搜索域，旧编号不能再被搜到。
    expect(searchable).not.toContain("source_notice_id");
    expect(searchable).not.toContain("reference");
    expect(searchable).not.toContain("title_cn");
    expect(filt).not.toContain("reference");
    const sortable = s.sortableAttributes ?? [];
    expect(sortable).toContain("deadline_at");
    expect(sortable).not.toContain("deadline_ts");
  });

  it("索引文档只带三语标题，不存正文或结构化拆解内容", () => {
    const d = doc({
      title_orig: "Original title",
      title_zh: "中文标题",
      title_en: "English title",
      content_orig: "Original body",
      content_zh: "结构化拆解",
      content_en: "English breakdown",
    });
    expect(d.title_en).toBe("English title");
    expect(d).not.toHaveProperty("content_orig");
    expect(d).not.toHaveProperty("content_zh");
    expect(d).not.toHaveProperty("content_en");
  });
});

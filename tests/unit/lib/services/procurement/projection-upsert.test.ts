import { describe, it, expect } from "vitest";
import {
  buildPublicDescription,
  syncProjectNoticeDraft,
  upsertProjection,
} from "@/lib/services/procurement/projection";

describe("upsertProjection — 平台采购公告投影口径", () => {
  it("公告正文只取用户背景，不再把品目清单拼回正文", () => {
    expect(buildPublicDescription(
      { background: "学校教室采购学生课桌椅", title_zh: "Test notice" } as never,
      [{ name_zh: "学生课桌", spec: "钢木", quantity: 2000, qty_unit: "套" }],
    )).toBe("学校教室采购学生课桌椅");
  });

  it("审核通过后的平台公告写 entry_source=2 且 rfq_status=2（与后台有效公告门控一致）", async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes("SELECT id FROM notice")) return [[], []];
        if (sql.trim().startsWith("INSERT INTO notice")) return [{ insertId: 101 }, []];
        if (sql.includes("DELETE FROM notice_doc")) return [{ affectedRows: 0 }, []];
        return [[], []];
      },
    };
    const src = {
      projectId: 1,
      noticePk: null,
      reference: "OSPT-2026-1",
      buyerOrgName: "Test Buyer",
      buyerUserId: null,
      description: "desc",
      row: {
        title_zh: "Test notice",
        budget_public: 0,
        budget_amount: null,
        budget_currency: "CNY",
        quote_deadline_at: null,
        delivery_country: "CN",
        method: "rfq",
      },
    };

    const noticeId = await upsertProjection(db as never, src as never, 1_798_000_000);
    expect(noticeId).toBe(101);

    const insert = calls.find((c) => /INSERT INTO notice\b/.test(c.sql));
    expect(insert).toBeTruthy();
    const match = insert!.sql.match(/INSERT INTO notice \(([^)]+)\)/);
    expect(match).toBeTruthy();
    const cols = match![1].split(",").map((s) => s.trim().replace(/`/g, ""));
    const valueOf = (name: string) => {
      const i = cols.indexOf(name);
      expect(i, `列清单缺 ${name}`).toBeGreaterThanOrEqual(0);
      return insert!.params?.[i];
    };
    expect(valueOf("entry_source")).toBe(2);
    expect(valueOf("rfq_status")).toBe(2);
    expect(valueOf("title_orig")).toBe("Test notice");
    expect(valueOf("content_orig")).toBe("desc");
    expect(cols).not.toContain("title_zh");
    expect(cols).not.toContain("title_en");
    expect(cols).not.toContain("content_zh");
  });

  it("发布时直接写入 notice 子表：标包、品目、要求、UGT 和答疑时间点", async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes("SELECT id FROM notice WHERE id")) return [[{ id: 101 }], []];
        if (sql.includes("SELECT i.name_zh")) return [[{
          name_zh: "学生课桌", name_en: "Student desk", spec: "双人钢木", quantity: "2000",
          qty_unit: "套", ugt_code: "UGT-0301", attributes: { "材质": "钢木" },
          lot_no: "LOT-01",
        }], []];
        if (sql.includes("SELECT lot_no, title, scope_note")) {
          return [[{
            lot_no: "LOT-01", title: "课桌椅",
            technical_requirements: "钢架壁厚不低于 1.5mm",
          }], []];
        }
        if (sql.includes("SELECT qa_deadline_at FROM procurement_tender_configs")) {
          return [[{ qa_deadline_at: 1_799_000_000 }], []];
        }
        if (sql.includes("SELECT content_hash FROM procurement_revisions")) {
          return [[{ content_hash: "b".repeat(64) }], []];
        }
        if (sql.includes("SELECT id FROM notice_extract")) return [[], []];
        if (sql.includes("INSERT INTO notice_extract")) return [{ insertId: 501 }, []];
        return [[], []];
      },
    };
    const src = {
      projectId: 1, noticePk: 101, reference: "OSPR-2026-000001",
      buyerOrgName: "Test Buyer", buyerUserId: null, description: "采购课桌椅",
      row: {
        version_no: 2, title_zh: "Test notice", title_en: "Test notice EN",
        internal_project_no: "INT-001", object_types: "goods", method: "rfq",
        budget_public: 1, budget_amount: "100000", budget_currency: "CNY",
        quote_deadline_at: 1_799_500_000, delivery_country: "CN",
        delivery_city: "内罗毕", max_price_amount: "120000", other_notes: "样品随货",
        supplier_quals: "须有同类业绩", usage_env: "学校教室",
        payment_terms: "验收后付款", incoterm: "CIF", primary_ugt_code: "UGT-03",
        cert_requirements: JSON.stringify([{ name: "ISO 9001", mandatory: true }]),
      },
    };

    await upsertProjection(db as never, src as never, 1_799_000_000);

    const call = (sqlFragment: string) => calls.find((c) => c.sql.includes(sqlFragment));
    expect(call("INSERT INTO notice_extract")?.params?.[1]).toBe("platform-rfq-v1");
    expect(call("UPDATE notice SET active_extract_id")).toBeTruthy();
    expect(call("INSERT INTO notice_lot")?.params?.[0]).toEqual([[101, "LOT-01", "课桌椅"]]);
    const itemInsert = call("INSERT INTO notice_item");
    expect(itemInsert?.params?.[0]).toEqual([[
      501, 101, "LOT-01", 1, "学生课桌", "Student desk", "2000", "套",
      JSON.stringify({ "材质": "钢木", "规格": "双人钢木" }), "UGT-0301", 1, 2, null,
    ]]);
    const requirementInsert = call("INSERT INTO notice_requirement");
    const requirements = requirementInsert?.params?.[0] as unknown[][];
    expect(requirements.map((r) => r[6])).toEqual([
      "供应商资格要求", "使用环境/工况", "付款条件", "贸易术语",
      "最高限价", "交付国家", "交付城市", "其他补充事宜",
      "标包 LOT-01：技术要求", "资质要求：ISO 9001",
    ]);
    expect(call("INSERT INTO notice_ugt_label")?.params?.[0]).toEqual([
      [101, "UGT-03", 1, 1, "platform", 1, "zh"],
      [101, "UGT-0301", 2, 1, "platform", 0, "zh"],
    ]);
    expect(call("INSERT INTO notice_time_point")?.params?.[0]).toEqual([
      [101, 1, 1, 1_799_000_000, "Asia/Shanghai", 0, 2, "答疑截止"],
      [101, 4, 1, 1_799_500_000, "Asia/Shanghai", 0, 2, "报价开启"],
    ]);
  });

  it("草稿编辑同步到同一 notice 但仍保持未发布", async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const project = {
      id: 7, notice_pk: 101, reference: "OSPR-2026-000007", buyer_id: 1, version_no: 0,
      status: "draft", title_zh: "采购课桌椅", title_en: null, background: "学校教室采购",
      object_types: "goods", method: "rfq", budget_public: 0, budget_amount: "100000",
      budget_currency: "CNY", quote_deadline_at: 1_799_500_000,
      delivery_country: "CN", supplier_quals: "须有同类业绩", usage_env: "学校教室",
      payment_terms: "验收后付款", incoterm: "CIF", primary_ugt_code: "UGT-03",
    };
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes("SELECT * FROM procurement_projects")) return [[project], []];
        if (sql.includes("SELECT org_name, user_id")) return [[{ org_name: "Test Buyer", user_id: 5 }], []];
        if (sql.includes("FROM procurement_attachments")) return [[{
          filename: "采购清单.xlsx", file_key: "attach_7_1.xlsx", file_hash: "h".repeat(64), size_bytes: 10,
        }], []];
        if (sql.includes("SELECT id FROM notice WHERE id")) return [[{ id: 101 }], []];
        if (sql.includes("SELECT i.name_zh")) return [[{
          name_zh: "学生课桌", spec: "双人钢木", quantity: "2000", qty_unit: "套",
          ugt_code: "UGT-0301", attributes: null, lot_no: "LOT-01",
        }], []];
        if (sql.includes("SELECT lot_no, title, scope_note")) return [[{
          lot_no: "LOT-01", title: "课桌椅",
        }], []];
        if (sql.includes("SELECT qa_deadline_at")) return [[{ qa_deadline_at: 1_799_000_000 }], []];
        if (sql.includes("SELECT content_hash")) return [[], []];
        if (sql.includes("SELECT id FROM notice_extract")) return [[], []];
        if (sql.includes("INSERT INTO notice_extract")) return [{ insertId: 700 }, []];
        return [[], []];
      },
    };
    const noticeId = await syncProjectNoticeDraft(db as never, 7, 1_799_000_000);
    expect(noticeId).toBe(101);
    const update = calls.find((c) => c.sql.includes("UPDATE notice SET"));
    expect(update).toBeDefined();
    const cols = [...update!.sql.matchAll(/`([a-z_]+)` = \?/g)].map((m) => m[1]);
    const valueOf = (name: string) => update!.params?.[cols.indexOf(name)];
    expect(valueOf("lifecycle")).toBe(0);
    expect(valueOf("rfq_status")).toBe(1);
    expect(valueOf("published_at")).toBeNull();
    expect(valueOf("title_orig")).toBe("采购课桌椅");
    expect(valueOf("content_orig")).toBe("学校教室采购");
    expect(cols).not.toContain("title_zh");
    expect(cols).not.toContain("title_en");
    expect(cols).not.toContain("content_zh");
    expect(valueOf("deadline_at")).toBe(1_799_500_000);
    expect(calls.some((c) => c.sql.includes("INSERT INTO notice_item"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("INSERT INTO notice_requirement"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("INSERT INTO notice_doc"))).toBe(true);
  });
});

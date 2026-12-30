/**
 * 采购需求发布域核心单测（mock 连接池，不连库）
 * @module tests/unit/lib/services/procurement/core
 */
import { describe, it, expect, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { createProject, getProjectById, submitProject } from "@/lib/services/procurement/projects";
import { formatProjectReference, formatTenderNo, isProjectReference } from "@/lib/services/procurement/reference";
import { isBuyerPublishable, upsertBuyer } from "@/lib/services/procurement/buyers";
import { missingSubmitFields } from "@/lib/services/procurement/projects-types";
import {
  PROCUREMENT_BACKGROUND_MAX_LENGTH,
  PROCUREMENT_USAGE_ENV_MAX_LENGTH,
} from "@/shared/constants/procurement-text-limits";

const NOW = 1_777_593_600;

describe("reference — 编号器", () => {
  it("OSPR-{年}-{6位id}", () => {
    expect(formatProjectReference(7, NOW)).toBe("OSPR-2026-000007");
    expect(isProjectReference("OSPR-2026-000007")).toBe(true);
    expect(isProjectReference("OSRFQ-2026-000007")).toBe(false);
  });
  it("OSPT 同构", () => {
    expect(formatTenderNo(3, NOW)).toBe("OSPT-2026-000003");
  });
  it("非法 id 抛错", () => {
    expect(() => formatProjectReference(0, NOW)).toThrow();
  });
});

describe("采购品类必填（L1-L3）", () => {
  const categoryFields = {
    title_zh: "刚果农业机械设备采购（17 个包）",
    purpose: "real",
    object_types: "goods",
    delivery_country: "CD",
    delivery_city: "金沙萨",
    quote_deadline_at: NOW + 86_400,
    authorize_publish: 1,
    method: "rfq",
    background: "多品类农业机械采购，详见附件清单",
    payment_terms: "验收后 30 日内付款",
    supplier_quals: "无特殊要求",
    budget_currency: "USD",
    budget_amount: null as string | null,
    max_price_amount: null as string | null,
  };
  const categoryItems = [{
    name_zh: "锄头", spec: "标准款", quantity: 400, qty_unit: "台",
  }];

  it("没有品类不能通过必填校验", () => {
    expect(missingSubmitFields({
      ...categoryFields, primary_ugt_code: null,
    }, categoryItems, NOW)).toContain("category");
  });

  it("只选到 L1 也可以通过必填校验", () => {
    expect(missingSubmitFields({
      ...categoryFields, primary_ugt_code: "UGT-05",
    }, categoryItems, NOW)).toEqual([]);
  });

  it("供应商资格说明改由附件承载，不再要求填写文本字段", () => {
    const fields = { ...categoryFields, primary_ugt_code: "UGT-05" };
    delete (fields as Record<string, unknown>).supplier_quals;
    expect(missingSubmitFields(fields, categoryItems, NOW)).toEqual([]);
  });

  it("最高限价不能高于预算金额", () => {
    expect(missingSubmitFields({
      ...categoryFields, primary_ugt_code: "UGT-05", budget_amount: "1000", max_price_amount: "2000",
    }, categoryItems, NOW)).toContain("max_price_over_budget");
  });

  it("超过 L3 的品类不能通过必填校验", () => {
    expect(missingSubmitFields({
      ...categoryFields, primary_ugt_code: "UGT-05050101",
    }, categoryItems, NOW)).toContain("category");
  });
});

describe("buyers — 主体 upsert 与发布闸", () => {
  function poolWith(rowsByLike: Array<[string, unknown[]]>) {
    const db = {
      query: vi.fn(async (sql: string) => {
        for (const [needle, rows] of rowsByLike) if (sql.includes(needle)) return [rows];
        return [[]];
      }),
      execute: vi.fn(async () => [{ affectedRows: 1 }]),
    } as unknown as Pool;
    return db;
  }

  it("未认证主体不可发布", () => {
    expect(isBuyerPublishable({ status: "pending" })).toBe(false);
    expect(isBuyerPublishable({ status: "verified" })).toBe(true);
  });

  it("首次保存：INSERT pending，再 PATCH 补齐资料", async () => {
    const db = poolWith([["SELECT * FROM procurement_buyers", []]]);
    const r1 = await upsertBuyer(db, { userId: 42, fields: { org_name: "西安某新能源有限公司" } });
    expect(r1.status).toBe("pending");

    const r2 = await upsertBuyer(db, {
      userId: 42,
      fields: { org_name: "西安某新能源有限公司", country: "中国" },
    });
    expect(r2.ok).toBe(true);
  });

  it("已核验主体改注册号 → 状态回落 pending（防先核验后改名绕过）", async () => {
    const db = poolWith([
      [
        "SELECT * FROM procurement_buyers",
        [
          {
            id: 1,
            user_id: 42,
            org_name: "旧名称",
            reg_no: "91610100OLD",
            status: "verified",
            created_at: NOW,
            updated_at: NOW,
          },
        ],
      ],
    ]);
    const r = await upsertBuyer(db, { userId: 42, fields: { reg_no: "91610100NEW" } });
    expect(r.status).toBe("pending");
  });

  // ── 重提语义（迁移 017）：need_info 补件重提 / 换证据重核 / 队列位置不被打乱 ──
  function capturePool(row: Record<string, unknown> | null) {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const db = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        if (sql.includes("SELECT * FROM procurement_buyers")) return [row ? [row] : []];
        return [{ affectedRows: 1 }];
      }),
      execute: vi.fn(async () => [{ affectedRows: 1 }]),
    } as unknown as Pool;
    const update = () => calls.find((c) => c.sql.startsWith("UPDATE procurement_buyers SET"));
    return { db, calls, update };
  }

  const buyerRow = (over: Record<string, unknown>) => ({
    id: 1,
    user_id: 42,
    org_name: "西安某新能源有限公司",
    reg_no: "91610100OLD",
    official_email: "buy@a.com",
    license_file_hash: "hash-old",
    status: "pending",
    submitted_at: 1_000,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  });

  it("首次保存：INSERT 一并落 submitted_at（进队列时间）", async () => {
    const { db, calls } = capturePool(null);
    await upsertBuyer(db, { userId: 42, at: NOW, fields: { org_name: "西安某新能源有限公司" } });
    const insert = calls.find((c) => c.sql.startsWith("INSERT INTO procurement_buyers"));
    expect(insert?.sql).toContain("submitted_at");
    expect(insert?.params).toEqual([42, "西安某新能源有限公司", NOW, NOW, NOW]);
  });

  it("need_info 补件再保存 → 回到 pending 并刷新 submitted_at（否则被打回的人永远卡住）", async () => {
    const { db, update } = capturePool(buyerRow({ status: "need_info" }));
    const r = await upsertBuyer(db, { userId: 42, at: NOW, fields: { license_file_hash: "hash-new" } });
    expect(r.status).toBe("pending");
    const u = update();
    expect(u?.sql).toContain("submitted_at = ?");
    expect(u?.params).toContain("pending");
    expect(u?.params?.at(-1)).toBe(1);
  });

  it("已核验主体换执照 → 回落 pending（核验证据不能悄悄换掉）", async () => {
    const { db, update } = capturePool(buyerRow({ status: "verified" }));
    const r = await upsertBuyer(db, { userId: 42, at: NOW, fields: { license_file_hash: "hash-another-company" } });
    expect(r.status).toBe("pending");
    expect(update()?.sql).toContain("submitted_at = ?");
  });

  it("已核验主体只改官网 → 保持 verified，不刷新 submitted_at", async () => {
    const { db, update } = capturePool(buyerRow({ status: "verified" }));
    const r = await upsertBuyer(db, { userId: 42, at: NOW, fields: { website: "https://new.example.org" } });
    expect(r.status).toBe("verified");
    expect(update()?.sql).not.toContain("submitted_at = ?");
  });

  it("pending 重复保存 → 不刷新 submitted_at（避免把队尾刷成队首）", async () => {
    const { db, update } = capturePool(buyerRow({ status: "pending", submitted_at: 1_000 }));
    const r = await upsertBuyer(db, { userId: 42, at: NOW, fields: { website: "https://new.example.org" } });
    expect(r.status).toBe("pending");
    expect(update()?.sql).not.toContain("submitted_at = ?");
  });

  it("restricted 不自动放开（人工判定的不予使用，须走申诉）", async () => {
    const { db } = capturePool(buyerRow({ status: "restricted" }));
    const r = await upsertBuyer(db, { userId: 42, at: NOW, fields: { org_name: "换个名字试试" } });
    expect(r.status).toBe("restricted");
  });
});

describe("projects — 创建与提交（确认最终版本）", () => {
  function fakeConn(handlers: Array<[string, (sql: string) => unknown]>) {
    const calls: Array<[string, unknown[] | undefined]> = [];
    const execCalls: Array<[string, unknown[] | undefined]> = [];
    const conn = {
      beginTransaction: vi.fn().mockResolvedValue(undefined),
      commit: vi.fn().mockResolvedValue(undefined),
      rollback: vi.fn().mockResolvedValue(undefined),
      release: vi.fn(),
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        calls.push([sql, params]);
        if (sql.includes("INSERT INTO procurement_projects")) return [{ insertId: 7 }];
        if (sql.includes("kind IN ('requirement', 'tech_doc')")) {
          const explicit = handlers.find(([needle]) => needle.includes("requirement"));
          return explicit ? explicit[1](sql) : [[{ id: 8 }]];
        }
        for (const [needle, ret] of handlers) if (sql.includes(needle)) return ret(sql);
        return [{ affectedRows: 1 }];
      }),
      execute: vi.fn(async (sql: string, params?: unknown[]) => {
        execCalls.push([sql, params]);
        return [{ affectedRows: 1 }];
      }),
    };
    const pool = { getConnection: vi.fn().mockResolvedValue(conn) } as unknown as Pool;
    return { pool, conn, calls, execCalls };
  }

  it("公告字段读取优先取 notice，项目表只作历史兜底", async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("SELECT * FROM procurement_projects_effective")) {
          return [[{
            id: 7, notice_pk: 101, title_zh: "旧标题", title_en: null, background: "旧背景",
            quote_deadline_at: 1, incoterm: "EXW", payment_terms: "旧付款条件",
          }], []];
        }
        if (sql.includes("FROM notice WHERE id")) {
          return [[{
            title_orig: "公告原标题", title_zh: "公告中文标题", title_en: "Notice EN", content_orig: "公告原始背景",
            content_zh: "公告中文背景", deadline_at: 222, incoterm: "CIF", payment_terms: "新付款条件",
          }], []];
        }
        return [[], []];
      },
    };
    const row = await getProjectById(db as never, 7);
    expect(row?.title_zh).toBe("公告中文标题");
    expect(row?.title_en).toBe("Notice EN");
    expect(row?.background).toBe("公告中文背景");
    expect(row?.quote_deadline_at).toBe(222);
    expect(row?.incoterm).toBe("CIF");
    expect(row?.payment_terms).toBe("新付款条件");
  });

  it("公告当前语言内容为空时，标题和背景回退到原文列", async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("SELECT * FROM procurement_projects_effective")) {
          return [[{
            id: 7, notice_pk: 101, title_zh: "旧标题", title_en: null, background: "旧背景",
            quote_deadline_at: 1, incoterm: "EXW", payment_terms: "旧付款条件",
          }], []];
        }
        if (sql.includes("FROM notice WHERE id")) {
          return [[{
            title_orig: "公告原标题", title_zh: null, title_en: null, content_orig: "公告原始背景",
            content_zh: null, deadline_at: 222, incoterm: "CIF", payment_terms: "新付款条件",
          }], []];
        }
        return [[], []];
      },
    };
    const row = await getProjectById(db as never, 7);
    expect(row?.title_zh).toBe("公告原标题");
    expect(row?.background).toBe("公告原始背景");
  });

  it("创建：PENDING 占位 → OSPR 编号同事务回填", async () => {
    const { pool, calls } = fakeConn([]);
    const r = await createProject(pool, { buyerId: 1, at: NOW });
    expect(r.projectId).toBe(7);
    expect(r.reference).toBe("OSPR-2026-000007");
    expect(calls.some(([sql]) => sql.includes("UPDATE procurement_projects SET reference"))).toBe(true);
  });

  it("创建草稿即生成 notice 身份，草稿不可公开", async () => {
    const { pool, calls } = fakeConn([
      ["INSERT INTO notice\n", () => [{ insertId: 99 }]],
      ["INSERT INTO notice ", () => [{ insertId: 99 }]],
    ]);
    const r = await createProject(pool, { buyerId: 1, at: NOW });
    expect(r.reference).toBe("OSPR-2026-000007");
    const noticeInsert = calls.find(([sql]) => sql.includes("INSERT INTO notice"));
    expect(noticeInsert).toBeDefined();
    expect(noticeInsert![0]).toContain("rfq_status");
    expect(noticeInsert![0]).toContain("entry_source");
    expect(noticeInsert![1]).toEqual(["OSPR-2026-000007", "OSPR-2026-000007", NOW, NOW]);
    expect(calls.some(([sql, params]) =>
      sql.includes("UPDATE procurement_projects SET notice_pk") && params?.[0] === 99,
    )).toBe(true);
  });

  it("提交：冻结快照 + version_no+1 + 附件挂版本", async () => {
    const projectRow = {
      id: 7,
      reference: "OSPR-2026-000007",
      buyer_id: 1,
      version_no: 1,
      status: "draft",
      title_zh: "采购光伏组件 10MW",
      purpose: "real",
      object_types: "goods",
      primary_ugt_code: "UGT-0301",
      delivery_country: "肯尼亚",
      delivery_city: "内罗毕",
      quote_deadline_at: NOW + 86_400,
      authorize_publish: 1,
      background: "采购光伏组件用于园区供电",
      created_at: NOW,
    };
    const { pool, calls, conn } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      [
        "SELECT id, status, version_no, buyer_id FROM procurement_projects_effective",
        () => [[{ id: 7, status: "draft", version_no: 1, buyer_id: 1 }]],
      ],
      [
        "FROM procurement_items",
        () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件" }]],
      ],
      ["FROM procurement_attachments", () => [[{
        file_key: "attach_7_1_1.pdf", kind: "purchase_list", file_hash: "hash", lot_no: null,
      }]]],
      ["FROM procurement_lots", () => [[{ lot_no: "LOT-01", title: "光伏组件" }]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
    ]);

    const r = await submitProject(pool, { projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.versionNo).toBe(2);

    const rev = calls.find(([sql]) => sql.includes("INSERT INTO procurement_revisions"));
    expect(rev).toBeDefined();
    const snapshot = JSON.parse(String(rev![1]?.[2]));
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.attachments).toHaveLength(1);

    const attachMove = calls.find(([sql]) => sql.includes("UPDATE procurement_attachments SET version_no"));
    expect(attachMove).toBeDefined();

    const transition = calls.find(([sql]) => sql.includes("UPDATE procurement_projects") && sql.includes("status = ?"));
    expect(transition).toBeDefined();
    expect(transition![1]).not.toContain("UGT-0301");
    expect(conn.commit).toHaveBeenCalledOnce();
  });

  it("提交：平台生成文件写入上传字节并随当前版本进入快照", async () => {
    const projectRow = {
      id: 7, reference: "OSPR-2026-000007", buyer_id: 1, version_no: 0, status: "draft",
      title_zh: "采购光伏组件 10MW", purpose: "real", object_types: "goods",
      primary_ugt_code: "UGT-0301", delivery_country: "肯尼亚",
      quote_deadline_at: NOW + 86_400, authorize_publish: 1, created_at: NOW,
      background: "采购光伏组件用于园区供电", method: "rfq", budget_currency: "USD",
    };
    const { pool, execCalls, calls } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["SELECT id, status, version_no, buyer_id FROM procurement_projects_effective", () => [[{
        id: 7, status: "draft", version_no: 0, buyer_id: 1,
      }]]],
      ["FROM procurement_items", () => [[]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
      ["FROM procurement_attachments", () => [[
        { file_key: "attach_7_1_1.pdf", kind: "purchase_list", file_hash: "hash-1", filename: "采购清单.pdf" },
        { file_key: "attach_7_1_2.pdf", kind: "requirement", file_hash: "hash-2", filename: "采购文件.pdf" },
        { file_key: "attach_7_system_1_0.docx", kind: "generated_procurement_file", file_hash: "hash-gen", filename: "01_采购文件主体（平台规则版）.docx" },
      ]]],
      ["FROM procurement_lots", () => [[]]],
    ]);
    const r = await submitProject(pool, {
      projectId: 7,
      confirmedBy: 42,
      listConsistencyConfirmed: true,
      generatedDocs: [{
        kind: "generated_procurement_file",
        filename: "01_采购文件主体（平台规则版）.docx",
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: Buffer.from("generated-doc"),
      }],
      at: NOW,
    });
    expect(r.ok).toBe(true);
    const uploadInsert = execCalls.find(([sql]) => sql.includes("INSERT INTO upload_files"));
    expect(uploadInsert?.[1]?.[1]).toEqual(Buffer.from("generated-doc"));
    const attachmentInsert = execCalls.find(([sql]) => sql.includes("INSERT INTO procurement_attachments"));
    expect(attachmentInsert?.[1]?.[1]).toBe("generated_procurement_file");
    expect(attachmentInsert?.[0]).toContain("VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, NULL)");
    const rev = calls.find(([sql]) => sql.includes("INSERT INTO procurement_revisions"));
    const snapshot = JSON.parse(String(rev?.[1]?.[2]));
    expect(snapshot.attachments.some((a: { kind: string }) => a.kind === "generated_procurement_file")).toBe(true);
  });

  it("明细及附件中的交付、付款等细节不再作为结构化必填项", async () => {
    const projectRow = {
      id: 7, reference: "OSPR-2026-000007", buyer_id: 1, version_no: 0, status: "draft",
      title_zh: "刚果农业机械设备采购（17 个包）", purpose: "real", object_types: "goods",
      primary_ugt_code: "UGT-05", delivery_country: "CD",
      quote_deadline_at: NOW + 86_400, authorize_publish: 1, created_at: NOW,
      method: "rfq", background: "多品类农业机械采购，详见采购清单附件",
      budget_currency: "USD",
    };
    const { pool, calls } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["FROM procurement_items", () => [[]]],
      ["FROM procurement_attachments", () => [[{
        file_key: "purchase-list-presentation.pptx", kind: "purchase_list", file_hash: "hash", lot_no: null,
      }]]],
      ["FROM procurement_lots", () => [[]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
      ["SELECT id, status, version_no, buyer_id FROM procurement_projects_effective", () => [[{
        id: 7, status: "draft", version_no: 0, buyer_id: 1,
      }]]],
    ]);
    const r = await submitProject(pool, {
      projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const rev = calls.find(([sql]) => sql.includes("INSERT INTO procurement_revisions"));
    expect(rev).toBeDefined();
    const snapshot = JSON.parse(String(rev![1]?.[2]));
    expect(snapshot.items).toEqual([]);
    expect(snapshot.attachments).toHaveLength(1);
    const transition = calls.find(([sql]) => sql.includes("UPDATE procurement_projects") && sql.includes("status = ?"));
    expect(transition![1]).toContain(null);
  });

  it("提交必须确认采购清单附件与结构化报价明细一致", async () => {
    const projectRow = {
      id: 7, reference: "OSPR-2026-000007", buyer_id: 1, version_no: 1, status: "draft",
      title_zh: "采购光伏组件 10MW", purpose: "real", object_types: "goods",
      primary_ugt_code: "UGT-0301", delivery_country: "肯尼亚", delivery_city: "内罗毕",
      quote_deadline_at: NOW + 86_400, authorize_publish: 1, created_at: NOW,
      background: "采购光伏组件用于园区供电",
    };
    const { pool } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["FROM procurement_items", () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件" }]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
    ]);
    expect(await submitProject(pool, {
      projectId: 7, confirmedBy: 42, listConsistencyConfirmed: false, at: NOW,
    })).toEqual({ ok: false, reason: "consistency_required" });
  });

  it("提交必须至少有一份采购清单附件", async () => {
    const projectRow = {
      id: 7, reference: "OSPR-2026-000007", buyer_id: 1, version_no: 1, status: "draft",
      title_zh: "采购光伏组件 10MW", purpose: "real", object_types: "goods",
      primary_ugt_code: "UGT-0301", delivery_country: "肯尼亚", delivery_city: "内罗毕",
      quote_deadline_at: NOW + 86_400, authorize_publish: 1, created_at: NOW,
      background: "采购光伏组件用于园区供电",
    };
    const { pool } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["FROM procurement_items", () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件" }]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
      ["FROM procurement_attachments", () => [[]]],
    ]);
    expect(await submitProject(pool, {
      projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW,
    })).toEqual({ ok: false, reason: "missing_purchase_list" });
  });

  it("提交必须同时上传采购需求说明书或技术规格书", async () => {
    const projectRow = {
      id: 7, reference: "OSPR-2026-000007", buyer_id: 1, version_no: 1, status: "draft",
      title_zh: "采购光伏组件 10MW", purpose: "real", object_types: "goods",
      primary_ugt_code: "UGT-0301", delivery_country: "肯尼亚",
      quote_deadline_at: NOW + 86_400, authorize_publish: 1, created_at: NOW,
      background: "采购光伏组件用于园区供电", method: "rfq", budget_currency: "USD",
    };
    const { pool, calls, conn } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["FROM procurement_items", () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件" }]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
      ["kind IN ('requirement', 'tech_doc')", () => [[]]],
      ["FROM procurement_attachments", () => [[{
        file_key: "attach_7_1_1.pdf", kind: "purchase_list", file_hash: "hash",
      }]]],
    ]);
    expect(await submitProject(pool, {
      projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW,
    })).toEqual({ ok: false, reason: "missing_procurement_file" });
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_revisions"))).toBe(false);
    expect(conn.commit).not.toHaveBeenCalled();
  });

  it("同一采购主体/主品目/截止时间重复：自动关联已有需求，不生成新版本或重复提交", async () => {
    const projectRow = {
      id: 7,
      reference: "OSPR-2026-000007",
      buyer_id: 1,
      version_no: 1,
      status: "draft",
      method: "rfq",
      title_zh: "采购光伏组件 10MW",
      purpose: "real",
      object_types: "goods",
      primary_ugt_code: "UGT-0301",
      delivery_country: "肯尼亚",
      delivery_city: "内罗毕",
      quote_deadline_at: NOW + 86_400,
      authorize_publish: 1,
      background: "光伏项目需要",
      budget_currency: "USD",
      payment_terms: "30 天付款",
      supplier_quals: "具备出口资质",
      duplicate_of_project_id: null,
    };
    const existing = {
      project_id: 9,
      reference: "OSPR-2026-000009",
      title_zh: "采购光伏组件 10MW",
      status: "published",
    };
    const { pool, calls, conn } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      [
        "FROM procurement_items",
        () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件", spec: "单晶硅", quantity: 10, qty_unit: "MW" }]],
      ],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
      ["FROM procurement_attachments", () => [[{
        id: 1, file_key: "attach_7_1_1.pdf", kind: "purchase_list", file_hash: "hash",
      }]]],
      ["FROM v_procurement_active_duplicate_keys", () => [[existing]]],
    ]);

    const r = await submitProject(pool, { projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW });

    expect(r).toEqual({
      ok: false,
      reason: "duplicate_linked",
      duplicate: {
        id: 9,
        reference: "OSPR-2026-000009",
        titleZh: "采购光伏组件 10MW",
        status: "published",
      },
    });
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_revisions"))).toBe(false);
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_events") && sql.includes("'duplicate_linked'"))).toBe(true);
    const link = calls.find(([sql]) => sql.includes("SET duplicate_of_project_id = ?"));
    expect(link?.[1]?.slice(0, 3)).toEqual([9, NOW, 7]);
    expect(conn.commit).toHaveBeenCalledOnce();
  });

  it("原关联需求已失效或本需求已改匹配键：解除旧关联并允许重新提交", async () => {
    const projectRow = {
      id: 7,
      reference: "OSPR-2026-000007",
      buyer_id: 1,
      version_no: 1,
      status: "draft",
      method: "rfq",
      title_zh: "采购光伏组件 10MW",
      purpose: "real",
      object_types: "goods",
      primary_ugt_code: "UGT-0302",
      delivery_country: "肯尼亚",
      delivery_city: "内罗毕",
      quote_deadline_at: NOW + 172_800,
      authorize_publish: 1,
      background: "光伏项目需要",
      budget_currency: "USD",
      payment_terms: "30 天付款",
      supplier_quals: "具备出口资质",
      duplicate_of_project_id: 99,
    };
    const { pool, calls } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      [
        "SELECT id, status, version_no, buyer_id FROM procurement_projects_effective",
        () => [[{ id: 7, status: "draft", version_no: 1, buyer_id: 1 }]],
      ],
      [
        "FROM procurement_items",
        () => [[{ id: 1, ugt_code: "UGT-0302", line_no: 1, name_zh: "组件", spec: "单晶硅", quantity: 10, qty_unit: "MW" }]],
      ],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "verified" }]]],
      ["FROM v_procurement_active_duplicate_keys", () => [[]]],
      ["FROM procurement_attachments", () => [[{
        file_key: "attach_7_1_1.pdf", kind: "purchase_list", file_hash: "hash",
      }]]],
      ["FROM procurement_lots", () => [[]]],
    ]);

    const r = await submitProject(pool, { projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW });

    expect(r.ok).toBe(true);
    expect(calls.some(([sql]) => sql.includes("duplicate_of_project_id = NULL"))).toBe(true);
  });

  it("主体未认证不可提交（资格前置，不再等审核通过才打回）", async () => {
    const projectRow = {
      id: 7,
      reference: "OSPR-2026-000007",
      buyer_id: 1,
      version_no: 4,
      status: "draft",
      title_zh: "采购光伏组件 10MW",
      purpose: "real",
      object_types: "goods",
      primary_ugt_code: "UGT-0301",
      delivery_country: "肯尼亚",
      delivery_city: "内罗毕",
      quote_deadline_at: NOW + 86_400,
      authorize_publish: 1,
      background: "采购光伏组件用于园区供电",
    };
    const { pool, calls, conn } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["FROM procurement_items", () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件" }]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "pending" }]]],
    ]);
    const r = await submitProject(pool, { projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW });
    expect(r).toEqual({ ok: false, reason: "buyer_not_verified" });
    // 未认证时不落任何写入：快照、附件挂版本、状态转移都不该发生
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_revisions"))).toBe(false);
    expect(calls.some(([sql]) => sql.includes("UPDATE procurement_projects"))).toBe(false);
    expect(conn.commit).not.toHaveBeenCalled();
  });

  it("主体 restricted 同样拦在提交（与发布闸同一口径）", async () => {
    const projectRow = {
      id: 7,
      reference: "OSPR-2026-000007",
      buyer_id: 1,
      version_no: 4,
      status: "need_info",
      title_zh: "采购光伏组件 10MW",
      purpose: "real",
      object_types: "goods",
      primary_ugt_code: "UGT-0301",
      delivery_country: "肯尼亚",
      delivery_city: "内罗毕",
      quote_deadline_at: NOW + 86_400,
      authorize_publish: 1,
      background: "采购光伏组件用于园区供电",
    };
    const { pool } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["FROM procurement_items", () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件" }]]],
      ["SELECT status FROM procurement_buyers", () => [[{ status: "restricted" }]]],
    ]);
    const r = await submitProject(pool, { projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW });
    expect(r).toEqual({ ok: false, reason: "buyer_not_verified" });
  });

  it("必填项缺失时不允许提交（与页面 * 同口径）", async () => {
    const projectRow = {
      id: 7,
      reference: "OSPR-2026-000007",
      buyer_id: 1,
      version_no: 1,
      status: "draft",
      title_zh: "采购光伏组件 10MW",
      purpose: "real",
      object_types: "goods",
      primary_ugt_code: null,
      delivery_country: null,
      delivery_city: null,
      quote_deadline_at: null,
      authorize_publish: 0,
    };
    const { pool, calls, conn } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
      ["FROM procurement_items", () => [[{ id: 1, ugt_code: "UGT-0301", line_no: 1, name_zh: "组件" }]]],
    ]);
    const r = await submitProject(pool, { projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW });
    expect(r).toEqual({
      ok: false,
      reason: "missing_fields",
      fields: ["background", "delivery_country", "quote_deadline", "authorize_publish"],
    });
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_revisions"))).toBe(false);
    expect(conn.commit).not.toHaveBeenCalled();
  });

  it("项目背景或使用环境超长时不允许提交", async () => {
    const projectRow = {
      id: 7, reference: "OSPR-2026-000007", buyer_id: 1, version_no: 1, status: "draft",
      background: "字".repeat(PROCUREMENT_BACKGROUND_MAX_LENGTH + 1),
      usage_env: "字".repeat(PROCUREMENT_USAGE_ENV_MAX_LENGTH + 1),
    };
    const { pool, calls } = fakeConn([
      ["SELECT * FROM procurement_projects_effective", () => [[projectRow]]],
    ]);
    expect(await submitProject(pool, {
      projectId: 7, confirmedBy: 42, listConsistencyConfirmed: true, at: NOW,
    })).toEqual({ ok: false, reason: "text_too_long", fields: ["background", "usage_env"] });
    expect(calls.some(([sql]) => sql.includes("INSERT INTO procurement_revisions"))).toBe(false);
  });
});

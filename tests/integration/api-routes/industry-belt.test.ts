/**
 * /api/industry-belts 集成测试（产业带名录 · 公开只读）
 *
 * @description 覆盖三个名录端点的契约与口径：
 *              - GET /api/industry-belts：200 裸载荷 {items,total,page,pageSize}，
 *                实体字段 camelCase（industrySummary/supplierCount），非法 program 静默丢弃
 *              - GET /api/industry-belts/:id：200 视图 / 400 非法 id / 404 不存在或停用
 *              - GET /api/industry-belts/:id/suppliers：200 {items,total,page,pageSize,belt}，
 *                带不存在 404；供应商行经 toSupplierListView（mock，脱敏出口单独有测）
 *              Repo 全部 mock（真实 SQL 由 e2e 对真库验证），路由 + service 为真实实现。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { listBelts, findById, listSuppliersByBelt, beltsBySupplierIds } = vi.hoisted(() => ({
  listBelts: vi.fn(),
  findById: vi.fn(),
  listSuppliersByBelt: vi.fn(),
  beltsBySupplierIds: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/db/context", () => ({
  getContext: () => ({
    dbPool: {},
    supplier: {
      beltRepo: { listBelts, findById, listSuppliersByBelt, beltsBySupplierIds },
      industryRepo: {},
    },
  }),
}));

// 带下供应商行的视图装配（脱敏/行业标签）单独有覆盖，这里桩成轻映射
vi.mock("@/lib/services/suppliers-directory", () => ({
  toSupplierListView: vi.fn(async (rows: ReadonlyArray<{ id: number }>) =>
    rows.map((r) => ({ id: `sup-db-${r.id}` })),
  ),
}));

import { GET as listBeltsRoute } from "@/app/api/industry-belts/route";
import { GET as beltDetailRoute } from "@/app/api/industry-belts/[id]/route";
import { GET as beltSuppliersRoute } from "@/app/api/industry-belts/[id]/suppliers/route";

const beltRow = {
  id: 1,
  name: "苏州市纳米新材料集群",
  program: 1,
  batch: "2022第一批",
  province: "江苏省",
  city: "苏州市",
  industry_summary: "纳米新材料产业",
  industry_codes: ["UGT-I-03"],
  status: 1,
  sort: 0,
  supplier_count: 2,
};

function url(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  listBelts.mockResolvedValue({ items: [beltRow], total: 1 });
  findById.mockResolvedValue(beltRow);
  beltsBySupplierIds.mockResolvedValue(new Map());
});

describe("GET /api/industry-belts", () => {
  it("200 裸载荷：camelCase 视图 + 分页元数据", async () => {
    const res = await listBeltsRoute(url("/api/industry-belts"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: 1,
      name: "苏州市纳米新材料集群",
      program: 1,
      level: "national",
      industrySummary: "纳米新材料产业",
      industryCodes: ["UGT-I-03"],
      supplierCount: 2,
    });
    expect(body.items[0].industry_summary).toBeUndefined();
  });

  it("非法 program 静默丢弃（不进 SQL 条件）", async () => {
    await listBeltsRoute(url("/api/industry-belts?program=9"));
    expect(listBelts).toHaveBeenCalledWith(expect.objectContaining({ program: undefined }));
  });

  it("合法 program 透传", async () => {
    await listBeltsRoute(url("/api/industry-belts?program=2"));
    expect(listBelts).toHaveBeenCalledWith(expect.objectContaining({ program: 2 }));
  });

  it("认定级别归组筛选：national/province 透传，非法值丢弃", async () => {
    await listBeltsRoute(url("/api/industry-belts?level=national"));
    expect(listBelts).toHaveBeenCalledWith(expect.objectContaining({ level: "national" }));
    await listBeltsRoute(url("/api/industry-belts?level=province"));
    expect(listBelts).toHaveBeenCalledWith(expect.objectContaining({ level: "province" }));
    await listBeltsRoute(url("/api/industry-belts?level=city"));
    expect(listBelts).toHaveBeenCalledWith(expect.objectContaining({ level: undefined }));
  });

  it("省级名录（program=3）level 派生为 province", async () => {
    listBelts.mockResolvedValue({ items: [{ ...beltRow, id: 9, program: 3 }], total: 1 });
    const res = await listBeltsRoute(url("/api/industry-belts?program=3"));
    const body = await res.json();
    expect(body.items[0].level).toBe("province");
  });
});

describe("GET /api/industry-belts/:id", () => {
  it("200：带详情视图", async () => {
    const res = await beltDetailRoute(url("/api/industry-belts/1"), { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ id: 1, name: "苏州市纳米新材料集群", supplierCount: 2 });
  });

  it("400：非法 id", async () => {
    const res = await beltDetailRoute(url("/api/industry-belts/abc"), { params: Promise.resolve({ id: "abc" }) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBeTypeOf("number");
    expect(body.code).not.toBe(0);
    expect(typeof body.message).toBe("string");
  });

  it("404：带不存在（停用行走同一语义）", async () => {
    findById.mockResolvedValue(null);
    const res = await beltDetailRoute(url("/api/industry-belts/999"), { params: Promise.resolve({ id: "999" }) });
    expect(res.status).toBe(404);
  });
});

describe("GET /api/industry-belts/:id/suppliers", () => {
  it("200：供应商分页 + belt 快照", async () => {
    listSuppliersByBelt.mockResolvedValue({
      items: [{ id: 7, company: "某纳米材料公司" }],
      total: 1,
    });
    const res = await beltSuppliersRoute(url("/api/industry-belts/1/suppliers"), { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.belt).toMatchObject({ id: 1, name: "苏州市纳米新材料集群" });
    expect(body.total).toBe(1);
    expect(body.items[0].id).toBe("sup-db-7");
    expect(listSuppliersByBelt).toHaveBeenCalledWith(1, 9, 0);
  });

  it("404：带不存在时不给空列表（404 语义统一）", async () => {
    findById.mockResolvedValue(null);
    const res = await beltSuppliersRoute(url("/api/industry-belts/999/suppliers"), { params: Promise.resolve({ id: "999" }) });
    expect(res.status).toBe(404);
    expect(listSuppliersByBelt).not.toHaveBeenCalled();
  });
});

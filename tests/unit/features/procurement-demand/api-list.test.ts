/**
 * 我的采购需求列表 API 客户端：分页参数拼装（page / page_size）
 * @module tests/unit/features/procurement-demand/api-list
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock("@/core/http", () => ({ api: apiMock }));

import { fetchMyProjects } from "@/features/procurement-demand/api";

describe("fetchMyProjects — 服务端分页契约", () => {
  beforeEach(() => apiMock.mockReset());

  it("缺省不带查询串（后端默认 page=1 / page_size=20）", async () => {
    apiMock.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20 });

    await fetchMyProjects();

    expect(apiMock).toHaveBeenCalledWith("/api/procurement/projects");
  });

  it("翻页时按 snake_case 传 page / page_size（与 API 契约一致）", async () => {
    apiMock.mockResolvedValue({ items: [], total: 0, page: 3, page_size: 10 });

    await fetchMyProjects({ page: 3, pageSize: 10 });

    expect(apiMock).toHaveBeenCalledWith("/api/procurement/projects?page=3&page_size=10");
  });

  it("状态过滤与分页可叠加", async () => {
    apiMock.mockResolvedValue({ items: [], total: 0, page: 2, page_size: 10 });

    await fetchMyProjects({ status: "closed", page: 2, pageSize: 10 });

    expect(apiMock).toHaveBeenCalledWith("/api/procurement/projects?status=closed&page=2&page_size=10");
  });

  it("原样透出 items / total（调用方据此算总页数）", async () => {
    apiMock.mockResolvedValue({ items: [{ id: 1 }], total: 11, page: 1, page_size: 10 });

    const r = await fetchMyProjects({ page: 1, pageSize: 10 });

    expect(r.total).toBe(11);
    expect(r.items).toHaveLength(1);
  });
});

/**
 * GET /api/industry-belts/[id]/suppliers — 带下供应商分页（公开）
 *
 * @module app/api/industry-belts/[id]/suppliers/route
 * @description 产业带详情页的供应商列表数据源：与 /supplier 列表同一目录口径
 *              （company <> '测试' AND info_review_status='reviewed'），Supplier DTO
 *              脱敏出口零漂移。带不存在/停用返回 404，参数无效返回 400。
 */
import { NextRequest, NextResponse } from "next/server";
import { getIndustryBeltDetail, listBeltSuppliersPage } from "@/lib/services/industry-belt";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";

export const GET = withRoute<{ params: Promise<{ id: string }> }>(
  async (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const beltId = Number(id);
    if (!Number.isInteger(beltId) || beltId <= 0) {
      routeError(400, EC_INVALID_PARAMS, `无效的产业带 ID: ${id}`);
    }
    // 详情先校验带存在（404 语义统一：带不存在连空列表都不给）
    const belt = await getIndustryBeltDetail(beltId);
    if (!belt) {
      routeError(404, EC_NOT_FOUND, `产业带不存在: ${beltId}`);
    }
    const sp = new URL(_req.url).searchParams;
    const page = Math.max(Number(sp.get("page")) || 1, 1);
    const pageSize = Math.min(Math.max(Number(sp.get("pageSize")) || 9, 1), 50);

    const { items, total } = await listBeltSuppliersPage(beltId, page, pageSize);
    return NextResponse.json({ items, total, page, pageSize, belt });
  },
);

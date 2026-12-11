/**
 * GET /api/industry-belts/[id] — 产业带详情（公开）
 *
 * @module app/api/industry-belts/[id]/route
 * @description 单条产业带名录（启用行）。不存在或已停用返回 404（EC_NOT_FOUND），
 *              参数无效返回 400。
 */
import { NextRequest, NextResponse } from "next/server";
import { getIndustryBeltDetail } from "@/lib/services/industry-belt";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";

export const GET = withRoute<{ params: Promise<{ id: string }> }>(
  async (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const beltId = Number(id);
    if (!Number.isInteger(beltId) || beltId <= 0) {
      routeError(400, EC_INVALID_PARAMS, `无效的产业带 ID: ${id}`);
    }
    const belt = await getIndustryBeltDetail(beltId);
    if (!belt) {
      routeError(404, EC_NOT_FOUND, `产业带不存在: ${beltId}`);
    }
    return NextResponse.json(belt);
  },
);

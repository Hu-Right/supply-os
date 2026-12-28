/**
 * GET  /api/procurement/projects/[id]/contracts — 查看项目合同（采购方或中选供应商）
 * POST /api/procurement/projects/[id]/contracts — 采购方为全部中标结果生成合同草稿
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError, RouteError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INTERNAL_ERROR,
  EC_INVALID_PARAMS,
  EC_RFQ_NOT_FOUND,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import {
  generateProjectContracts,
  listProjectContracts,
} from "@/lib/services/procurement/contracts";

interface Ctx {
  params: Promise<{ id: string }>;
}

function parseProjectId(raw: string): number {
  const id = Number(raw);
  if (!Number.isFinite(id) || id <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }
  return id;
}

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const projectId = parseProjectId((await params).id);
  const result = await listProjectContracts(getPool(), { projectId, userId: auth.userId });
  if (!result.ok) {
    if (result.reason === "not_found") routeError(404, EC_RFQ_NOT_FOUND, "采购需求不存在");
    routeError(403, EC_FORBIDDEN, "无权查看该项目合同");
  }
  return NextResponse.json({
    contracts: result.contracts,
    canGenerate: result.canGenerate,
    missingAwards: result.missingAwards,
  });
});

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const projectId = parseProjectId((await params).id);
  try {
    const result = await generateProjectContracts(getPool(), {
      projectId,
      buyerUserId: auth.userId,
    });
    if (!result.ok) {
      if (result.reason === "forbidden") routeError(403, EC_FORBIDDEN, "无权生成该项目合同");
      routeError(409, EC_RFQ_STATE_INVALID, "仅已授标结案的采购需求可生成合同");
    }
    return NextResponse.json({ created: result.created, contractIds: result.contractIds });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects/[id]/contracts] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "合同生成失败，请稍后重试");
  }
});

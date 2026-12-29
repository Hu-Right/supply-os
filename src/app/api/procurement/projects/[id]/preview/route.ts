/**
 * /api/procurement/projects/[id]/preview — 发布前供应商视角预览
 *
 * @module app/api/procurement/projects/[id]/preview/route
 * @description 仅项目 owner 可读；返回与公开详情同一套裁剪规则（isOwner=false），
 *              但允许草稿/待补充状态，便于发布前检查供应商实际会看到的内容。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_FORBIDDEN, EC_INVALID_PARAMS, EC_RFQ_NOT_FOUND } from "@/shared/constants/api";
import { getProjectBundle, getProjectRevisionBundle } from "@/lib/services/procurement/projects";
import { projectDetailViewOf } from "@/lib/services/procurement/views";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }

  const pool = getPool();
  const bundle = await getProjectBundle(pool, projectId);
  if (!bundle) routeError(404, EC_RFQ_NOT_FOUND, "采购需求不存在");

  const [rows] = await pool.query(
    "SELECT p.id FROM procurement_projects_effective p JOIN procurement_buyers b ON b.id = p.buyer_id WHERE p.id = ? AND b.user_id = ? LIMIT 1",
    [projectId, auth.userId],
  );
  if ((rows as unknown[]).length === 0) routeError(403, EC_FORBIDDEN, "无权预览该需求");

  const url = new URL(req.url);
  const wantSubmitted = url.searchParams.get("version") === "submitted";

  let previewBundle = bundle;
  if (wantSubmitted) {
    previewBundle = (await getProjectRevisionBundle(pool, projectId)) ?? bundle;
  }

  return NextResponse.json(projectDetailViewOf(previewBundle, {
    isOwner: false,
    viewerUserId: auth.userId,
  }));
});

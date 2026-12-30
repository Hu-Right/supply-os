/**
 * /api/procurement/projects/:id/attachments/:attachmentId — 删除草稿期附件
 *
 * @description 只允许删除当前草稿版本（version_no=0）的附件；已提交冻结版本不可删除。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_FORBIDDEN, EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";
import { isProjectOwnedBy } from "@/lib/services/procurement/projects";
import { deleteDraftAttachment } from "@/lib/services/procurement/attachments";

interface Ctx {
  params: Promise<{ id: string; attachmentId: string }>;
}

export const DELETE = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id, attachmentId } = await params;
  const projectId = Number(id);
  const aid = Number(attachmentId);
  if (!Number.isFinite(projectId) || projectId <= 0 || !Number.isFinite(aid) || aid <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的附件 ID");
  }
  const pool = getPool();
  if (!(await isProjectOwnedBy(pool, projectId, auth.userId))) {
    routeError(403, EC_FORBIDDEN, "无权操作此项目");
  }
  const deleted = await deleteDraftAttachment(pool, projectId, aid);
  if (!deleted) {
    routeError(404, EC_NOT_FOUND, "附件不存在或已随版本冻结，不能删除");
  }
  return NextResponse.json({ id: aid, removed: true });
});

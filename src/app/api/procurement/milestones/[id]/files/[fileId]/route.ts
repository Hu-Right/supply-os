/**
 * DELETE /api/procurement/milestones/[id]/files/[fileId] — 移除未提交验收的证据。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INVALID_PARAMS,
  EC_NOT_FOUND,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import { deleteContractMilestoneFile } from "@/lib/services/procurement/contracts";

interface Ctx {
  params: Promise<{ id: string; fileId: string }>;
}

export const DELETE = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id, fileId } = await params;
  const milestoneId = Number(id);
  const evidenceId = Number(fileId);
  if (!Number.isFinite(milestoneId) || milestoneId <= 0 || !Number.isFinite(evidenceId) || evidenceId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的履约节点或证据 ID");
  }
  const result = await deleteContractMilestoneFile(getPool(), {
    milestoneId,
    fileId: evidenceId,
    userId: auth.userId,
  });
  if (!result.ok) {
    switch (result.reason) {
      case "not_found":
        routeError(404, EC_NOT_FOUND, "证据文件不存在");
        break;
      case "forbidden":
        routeError(403, EC_FORBIDDEN, "只有中选供应商可以移除自己的履约证据");
        break;
      default:
        routeError(409, EC_RFQ_STATE_INVALID, "提交验收后证据不可移除");
    }
  }
  return NextResponse.json({ ok: true });
});

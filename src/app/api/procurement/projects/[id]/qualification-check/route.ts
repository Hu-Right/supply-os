/**
 * GET /api/procurement/projects/[id]/qualification-check
 * 当前登录供应商对某 RFQ 强制认证的自检提示（只返回缺失名称，不返回其他供应商信息）。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_FORBIDDEN, EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";
import { resolveSupplierIdForUser } from "@/lib/services/procurement/responses-shared";
import { getMandatoryCertShortfall } from "@/lib/services/procurement/responses-supplier";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const projectId = Number((await params).id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }
  const pool = getPool();
  const [projects] = await pool.query(
    "SELECT id FROM procurement_projects_effective WHERE id = ? LIMIT 1",
    [projectId],
  );
  if ((projects as unknown[]).length === 0) {
    routeError(404, EC_NOT_FOUND, "项目不存在");
  }
  const supplierId = await resolveSupplierIdForUser(pool, auth.userId);
  if (!supplierId) routeError(403, EC_FORBIDDEN, "请先完成企业认证并绑定供应商账号");
  const missingCertNames = await getMandatoryCertShortfall(
    pool,
    projectId,
    supplierId,
    Math.floor(Date.now() / 1000),
  );
  return NextResponse.json({ ok: true, missingCertNames });
});

/**
 * /api/procurement/projects/[id]/award-lots — 按标包定标
 *
 * @module app/api/procurement/projects/[id]/award-lots/route
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INVALID_PARAMS,
  EC_RFQ_NOT_FOUND,
  EC_RFQ_NOT_OPENED,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import { awardLots, listAwardLots, type AwardLotInput } from "@/lib/services/procurement/award-lots";
import { isProjectOwnedBy } from "@/lib/services/procurement/projects";
import { resolveSupplierIdForUser } from "@/lib/services/procurement/responses";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  const reason = String(body.reason ?? "").trim();
  if (reason.length < 10) routeError(400, EC_INVALID_PARAMS, "定标理由需不少于 10 个字");
  const raw = Array.isArray(body.awards) ? body.awards : [];
  const awards: AwardLotInput[] = raw
    .map((item) => {
      const row = item as Record<string, unknown>;
      return { lotId: Number(row.lotId ?? 0), responseId: Number(row.responseId ?? 0) };
    })
    .filter((a) => a.lotId > 0 && a.responseId > 0);
  if (awards.length === 0) routeError(400, EC_INVALID_PARAMS, "请为至少一个标包选择中标供应商");

  const result = await awardLots(getPool(), { projectId, buyerUserId: auth.userId, awards, reason });
  if (!result.ok) {
    switch (result.reason) {
      case "forbidden":
        routeError(403, EC_FORBIDDEN, "无权为该需求定标");
        break;
      case "not_found":
        routeError(404, EC_RFQ_NOT_FOUND, "采购需求或标包不存在");
        break;
      case "not_opened":
        routeError(409, EC_RFQ_NOT_OPENED, "尚未开标，不能定标");
        break;
      case "use_single_award":
        routeError(409, EC_RFQ_STATE_INVALID, "该项目不适用按标包定标");
        break;
      case "incomplete_lots":
        routeError(409, EC_RFQ_STATE_INVALID, "必须为每个标包选择中标供应商");
        break;
      case "duplicate_lot":
        routeError(409, EC_RFQ_STATE_INVALID, "同一标包不能重复定标");
        break;
      case "max_award_lots":
        routeError(409, EC_RFQ_STATE_INVALID, "超过同一供应商最多中标包数");
        break;
      case "response_invalid":
        routeError(409, EC_RFQ_STATE_INVALID, "所选供应商没有该标包的有效报价");
        break;
      case "not_lowest":
        routeError(409, EC_RFQ_STATE_INVALID, "每个标包只能授予符合性通过的最低合格报价");
        break;
      default:
        routeError(409, EC_RFQ_STATE_INVALID, "当前状态不允许定标");
    }
  }
  return NextResponse.json({ ok: true, awards: result.awards });
});

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  const pool = getPool();

  let allowed = await isProjectOwnedBy(pool, projectId, auth.userId);
  if (!allowed) {
    const supplierId = await resolveSupplierIdForUser(pool, auth.userId);
    if (supplierId) {
      const [rows] = await pool.query(
        "SELECT id FROM procurement_responses WHERE project_id = ? AND supplier_id = ? LIMIT 1",
        [projectId, supplierId],
      );
      allowed = (rows as unknown[]).length > 0;
    }
  }
  if (!allowed) routeError(403, EC_FORBIDDEN, "无权查看定标结果");
  return NextResponse.json({ awards: await listAwardLots(pool, projectId) });
});

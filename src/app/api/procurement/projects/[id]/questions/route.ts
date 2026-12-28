/**
 * POST /api/procurement/projects/[id]/questions — 供应商在报价截止前提问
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
  EC_RFQ_QA_CLOSED,
} from "@/shared/constants/api";
import { askProjectQuestion } from "@/lib/services/procurement/questions";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  try {
    const result = await askProjectQuestion(getPool(), {
      projectId,
      userId: auth.userId,
      question: String(body.question ?? ""),
    });
    if (!result.ok) {
      switch (result.reason) {
        case "invalid_content":
          routeError(400, EC_INVALID_PARAMS, "问题需填写 4–1000 个字");
          break;
        case "not_supplier":
          routeError(403, EC_FORBIDDEN, "仅已完成供应商认证的账号可以提问");
          break;
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "采购需求不存在");
          break;
        default:
          routeError(409, EC_RFQ_QA_CLOSED, "报价已截止，或该需求当前不接受提问");
      }
    }
    return NextResponse.json({
      id: result.id,
      status: result.status,
      createdAt: result.createdAt,
    });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects/[id]/questions] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "问题提交失败，请稍后重试");
  }
});

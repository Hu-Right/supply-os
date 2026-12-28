/**
 * POST /api/procurement/questions/[id]/answer — 采购方公开答复供应商问题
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
import { answerProjectQuestion } from "@/lib/services/procurement/questions";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const questionId = Number(id);
  if (!Number.isFinite(questionId) || questionId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的问题 ID");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  try {
    const result = await answerProjectQuestion(getPool(), {
      questionId,
      buyerUserId: auth.userId,
      answer: String(body.answer ?? ""),
      nonSubstantiveAttestation: body.nonSubstantiveAttestation === true,
    });
    if (!result.ok) {
      switch (result.reason) {
        case "invalid_content":
          routeError(400, EC_INVALID_PARAMS, "答复需填写 4–2000 个字");
          break;
        case "attestation_required":
          routeError(400, EC_INVALID_PARAMS, "答复前必须确认不改变采购范围、供应商资格和评标办法");
          break;
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "问题不存在");
          break;
        case "forbidden":
          routeError(403, EC_FORBIDDEN, "无权答复该问题");
          break;
        default:
          routeError(409, EC_RFQ_QA_CLOSED, "该问题已答复，或报价已截止、需求不在可答复状态");
      }
    }
    return NextResponse.json({
      id: result.id,
      status: result.status,
      answeredAt: result.answeredAt,
    });
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/questions/[id]/answer] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "答复发布失败，请稍后重试");
  }
});

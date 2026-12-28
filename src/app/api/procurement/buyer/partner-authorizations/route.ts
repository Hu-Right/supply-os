/**
 * 采购主体管理第三方代理的发布授权。
 *
 * GET  : 我的授权 + 可选择代理账户/板块
 * POST : 创建授权（需先通过 /api/procurement/buyer/auth-doc 上传授权书）
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_FORBIDDEN, EC_INVALID_PARAMS } from "@/shared/constants/api";
import {
  createPartnerAuthorization,
  listAuthorizationTargets,
  listPartnerAuthorizations,
} from "@/lib/services/procurement/partner-authorizations";

export const GET = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  const db = getPool();
  const authorizations = await listPartnerAuthorizations(db, auth.userId);
  const targets = await listAuthorizationTargets(db);
  return NextResponse.json({ authorizations, targets });
});

export const POST = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  let body: Record<string, unknown>;
  try {
    body = await req.json() as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求数据格式错误");
  }
  const buyerId = Number(body.buyerId ?? 0);
  const partnerAccountId = Number(body.partnerAccountId ?? 0);
  if (!Number.isFinite(buyerId) || buyerId <= 0 || !Number.isFinite(partnerAccountId) || partnerAccountId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "缺少采购主体或代理账户");
  }
  const result = await createPartnerAuthorization(getPool(), {
    buyerUserId: auth.userId,
    buyerId,
    partnerAccountId,
    boardId: body.boardId == null || String(body.boardId) === "" ? null : String(body.boardId),
    fileKey: String(body.fileKey ?? ""),
    fileHash: String(body.fileHash ?? ""),
    validFrom: body.validFrom == null ? null : Number(body.validFrom),
    validUntil: Number(body.validUntil ?? 0),
  });
  if (!result.ok) {
    switch (result.reason) {
      case "buyer_invalid":
        routeError(403, EC_FORBIDDEN, "只能为本人已认证的采购主体出具授权");
        break;
      case "partner_invalid":
        routeError(400, EC_INVALID_PARAMS, "代理账户不存在或已停用");
        break;
      case "board_invalid":
        routeError(400, EC_INVALID_PARAMS, "该代理没有此板块的有效发布权限");
        break;
      case "invalid_validity":
        routeError(400, EC_INVALID_PARAMS, "授权有效期必须晚于当前时间，且不超过 10 年");
        break;
      case "file_invalid":
        routeError(400, EC_INVALID_PARAMS, "授权文件无效，请重新上传 PDF/图片");
        break;
      case "exists":
        routeError(409, EC_INVALID_PARAMS, "该代理对此主体/板块已有生效授权，无需重复创建");
        break;
      case "self_owned":
        routeError(400, EC_INVALID_PARAMS, "该主体与代理属于同一主账号，自发布无需委托授权");
        break;
    }
  }
  return NextResponse.json({ ok: true, id: result.id });
});

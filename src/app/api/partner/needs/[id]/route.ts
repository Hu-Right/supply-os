import { NextResponse } from "next/server";
import { apiError, UNAUTHENTICATED } from "@/partner/server/api";
import { getSessionAccount } from "@/partner/server/auth";
import { getCapabilitiesForAccount, getDemandDetail, hasBoardAccess } from "@/partner/server/queries";

/**
 * GET /api/partner/needs/:id
 * 权限边界：先看账号有没有 publish 能力，再看这条需求所属的板块有没有有效授权。
 * 别人的需求 id 猜中了也没用 —— 403。
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const account = await getSessionAccount();
  if (!account) return UNAUTHENTICATED();

  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) return apiError(400, "INVALID_ID", "需求 ID 不合法");

  if (!(await getCapabilitiesForAccount(account.id)).includes("publish")) {
    return apiError(403, "PUBLISH_FORBIDDEN", "当前账号没有板块发布权限");
  }

  const detail = await getDemandDetail(id, account.id);
  if (!detail) return apiError(404, "NOT_FOUND", "需求不存在");
  if (!(await hasBoardAccess(account.id, detail.boardId))) {
    return apiError(403, "BOARD_FORBIDDEN", "没有这个板块的访问权限");
  }

  return NextResponse.json(detail);
}

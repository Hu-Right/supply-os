import { NextRequest, NextResponse } from "next/server";
import {
  createWizardProject,
  getWizardAccount,
  getWizardBoard,
  getVerifiedBuyerForAgent,
} from "@/partner/server/procurement-wizard";
import { unauthenticatedWizard, wizardErrorResponse } from "@/partner/server/wizard-http";

/** POST /api/partner/procurement/projects — 国家行业代理创建 RFQ 草稿（与主站同一张表） */
export async function POST(req: NextRequest) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const body = (await req.json().catch(() => ({}))) as { boardId?: unknown; buyerId?: unknown };
    const boardId = typeof body.boardId === "string" ? body.boardId.trim() : "";
    if (!boardId) {
      return NextResponse.json(
        { error: { code: "BOARD_REQUIRED", message: "请选择发布板块" } },
        { status: 400 },
      );
    }
    const board = await getWizardBoard(account.id, boardId);
    if (!board) {
      return NextResponse.json(
        { error: { code: "BOARD_FORBIDDEN", message: "没有这个板块的发布权限" } },
        { status: 403 },
      );
    }
    const requestedBuyerId = Number(body.buyerId ?? 0);
    const buyer = await getVerifiedBuyerForAgent(
      account.id,
      board.id,
      Number.isFinite(requestedBuyerId) && requestedBuyerId > 0 ? requestedBuyerId : null,
    );
    if (!buyer) {
      return NextResponse.json(
        {
          error: {
            code: "VERIFIED_BUYER_REQUIRED",
            message: "当前发布账号没有可用的采购主体：请由采购主体完成认证或先取得其有效代理授权。",
          },
        },
        { status: 409 },
      );
    }
    const created = await createWizardProject(account, board, buyer);
    return NextResponse.json(created);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}

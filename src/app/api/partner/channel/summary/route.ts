import { NextResponse } from "next/server";
import { apiError, UNAUTHENTICATED } from "@/partner/server/api";
import { getSessionAccount } from "@/partner/server/auth";
import { getChannelSummaryForAccount } from "@/partner/server/queries";

/**
 * GET /api/partner/channel/summary
 * 渠道数据只来自「当前会话账号 → 绑定的渠道商记录」。
 * 不接受 client 传 invite_code / partnerId，没有绑定就 403。
 */
export async function GET() {
  const account = await getSessionAccount();
  if (!account) return UNAUTHENTICATED();

  const summary = await getChannelSummaryForAccount(account.id);
  if (!summary) return apiError(403, "CHANNEL_FORBIDDEN", "当前账号没有绑定有效的渠道商档案");

  return NextResponse.json(summary);
}

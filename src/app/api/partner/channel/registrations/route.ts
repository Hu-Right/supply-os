import { NextResponse } from "next/server";
import type { RegistrationFilter } from "@/partner/lib/types";
import { apiError, UNAUTHENTICATED } from "@/partner/server/api";
import { getSessionAccount } from "@/partner/server/auth";
import { getChannelGrantForAccount, listChannelRegistrations } from "@/partner/server/queries";

const ALLOWED: RegistrationFilter[] = ["all", "month", "week", "personal", "enterprise"];

/**
 * GET /api/partner/channel/registrations?filter=...&q=...
 * 这里没有 invite_code 参数：渠道码只能由服务端从会话账号查出来。
 */
export async function GET(req: Request) {
  const account = await getSessionAccount();
  if (!account) return UNAUTHENTICATED();

  if (!(await getChannelGrantForAccount(account.id))) {
    return apiError(403, "CHANNEL_FORBIDDEN", "当前账号没有绑定有效的渠道商档案");
  }

  const sp = new URL(req.url).searchParams;
  const rawFilter = sp.get("filter") || "all";
  const filter: RegistrationFilter = ALLOWED.includes(rawFilter as RegistrationFilter)
    ? (rawFilter as RegistrationFilter)
    : "all";
  const q = (sp.get("q") || "").slice(0, 60);

  const result = await listChannelRegistrations(account.id, filter, q);
  if (!result) return apiError(403, "CHANNEL_FORBIDDEN", "当前账号没有绑定有效的渠道商档案");

  return NextResponse.json(result);
}

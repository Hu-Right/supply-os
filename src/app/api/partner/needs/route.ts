import { NextResponse } from "next/server";
import { UNAUTHENTICATED } from "@/partner/server/api";
import { getSessionAccount } from "@/partner/server/auth";
import { getCapabilitiesForAccount, listDemandsForAccount } from "@/partner/server/queries";

/** GET /api/partner/needs — 只返回当前账号有板块授权的需求列表 */
export async function GET() {
  const account = await getSessionAccount();
  if (!account) return UNAUTHENTICATED();

  const caps = await getCapabilitiesForAccount(account.id);
  if (!caps.includes("publish")) {
    return NextResponse.json(
      { error: { code: "PUBLISH_FORBIDDEN", message: "当前账号没有板块发布权限" } },
      { status: 403 },
    );
  }
  return NextResponse.json({ items: await listDemandsForAccount(account.id) });
}

/**
 * 旧版单页/简版六步表单的 POST 入口已停用。
 *
 * 它绕过了 /api/partner/procurement/projects 的修订冻结、版本校验和完整服务端校验，
 * 留着会形成第二套发布口径。需要发布需求时只能使用 /partner/needs/new 的完整向导。
 */
export async function POST() {
  return NextResponse.json(
    {
      error: {
        code: "ENDPOINT_RETIRED",
        message: "旧发布接口已停用，请使用「发布需求」新版 RFQ 向导。",
      },
    },
    { status: 410 },
  );
}

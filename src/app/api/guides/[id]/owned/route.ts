/**
 * GET /api/guides/[id]/owned — 当前用户是否已购买该指南
 *
 * @description 门户按钮按「已购 → 直接下载 / 未购 → 显示购买」渲染。
 *              未登录返回 {owned:false}（200）：这是渲染态查询，不是受保护资源。
 */
import { NextRequest, NextResponse } from "next/server";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { extractUserKey } from "@/lib/middleware/auth";
import { hasPaidGuide } from "@/lib/services/guides/entitlement";
import { EC_INVALID_PARAMS } from "@/shared/constants/api";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const dynamic = "force-dynamic";

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) routeError(400, EC_INVALID_PARAMS, "无效的指南 ID");

  const auth = await extractUserKey(req).catch(() => null);
  if (!auth || !auth.userId) return NextResponse.json({ owned: false, loggedIn: false });
  const owned = await hasPaidGuide(auth.userId, id);
  return NextResponse.json({ owned: owned === true, loggedIn: true });
});

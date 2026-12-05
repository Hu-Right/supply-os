/**
 * GET /api/notices/home-columns — 首页三栏的公告列（热门商机 / 最新 RFQ）
 *
 * @module app/api/notices/home-columns/route
 * @description 2026-12-03 起首页这两栏直接从新主表 notice 取数：
 *              热门商机 = notice.is_opportunity = 1；最新 RFQ = procurement_type = 3。
 *              只取卡片字段，不 JOIN、不走 Meili、不写检索日志。公开面只给 title_orig。
 *
 *              响应：裸载荷 { items: NoticeItem[] }（与 unified-search 的 items 同契约）。
 *              缓存：公开聚合，HTTP 5 分钟（服务端数据源本身有 30 分钟重建/5s 级索引同步节奏）。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getHomeNoticeColumn, type HomeNoticeColumnKind } from "@/lib/services/notice-v2/home-columns";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS } from "@/shared/constants/api";

const KINDS: readonly HomeNoticeColumnKind[] = ["opportunity", "rfq"];

export const GET = withRoute(async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const type = sp.get("type") ?? "";
  if (!(KINDS as readonly string[]).includes(type)) {
    routeError(400, EC_INVALID_PARAMS, "type 必须是 opportunity 或 rfq");
  }
  const limit = Number(sp.get("limit")) || 20;
  // 公开面（`Cache-Control: public` 且按 URL 共享缓存，无法按账号个性化）：
  // 服务层只取 title_orig，不返回 title_zh。
  const items = await getHomeNoticeColumn(getPool(), type as HomeNoticeColumnKind, limit);
  return NextResponse.json({ items }, { headers: { "Cache-Control": "public, max-age=300" } });
});

/**
 * GET /api/industry-belts — 产业带名录列表（公开）
 *
 * @module app/api/industry-belts/route
 * @description 国家级产业集群口径的名录分页：只出启用带，每带带归属供应商数。
 *              请求参数 snake_case：program（1/2，非法丢弃）、province、q（带名/主导产业）、
 *              page、pageSize。名录与归属数据由种子脚本导入，本路由只读。
 */
import { NextRequest, NextResponse } from "next/server";
import { listIndustryBeltsPage } from "@/lib/services/industry-belt";
import { BELT_PROGRAMS, type BeltProgramLevel } from "@/lib/repos/industry-belt.repo";
import { withRoute } from "@/lib/middleware/route-handler";

export const GET = withRoute(async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const page = Math.max(Number(sp.get("page")) || 1, 1);
  // 上限 500：名录页翻页用 12/页；/supplier 的「产业带」筛选一次拉全量选项（≈500 条 ≈ 60KB）做客户端过滤
  const pageSize = Math.min(Math.max(Number(sp.get("pageSize")) || 12, 1), 500);
  const programRaw = Number(sp.get("program"));
  // 名录枚举外的一律丢弃（等同不筛选），不进 SQL
  const program = BELT_PROGRAMS.has(programRaw) ? programRaw : undefined;
  // 认定级别归组筛选：national = program 1/2，province = program 3/4；非法值丢弃
  const levelRaw = sp.get("level");
  const level = levelRaw === "national" || levelRaw === "province" ? (levelRaw as BeltProgramLevel) : undefined;
  const province = sp.get("province")?.trim() || undefined;
  const keyword = sp.get("q")?.trim() || undefined;

  const { items, total } = await listIndustryBeltsPage({ page, pageSize, program, level, province, keyword });
  return NextResponse.json({ items, total, page, pageSize });
});

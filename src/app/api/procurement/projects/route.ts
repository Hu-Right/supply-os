/**
 * /api/procurement/projects — 采购项目（七步流程第 2/3 步）
 *
 * @module app/api/procurement/projects/route
 * @description GET = 我的项目列表（工作台，status 过滤/分页）；POST = 创建草稿
 *              （编号 OSPR-{年}-{id} 创建即生成，限流 10 次/10 分钟）。
 *              前置：必须已有采购主体（PUT /api/procurement/buyer 先行）。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError, RouteError } from "@/lib/middleware/route-handler";
import { checkRateLimit } from "@/lib/middleware/rateLimiter";
import { EC_FORBIDDEN, EC_INTERNAL_ERROR, EC_INVALID_PARAMS } from "@/shared/constants/api";
import { createAgentProject, createProject, listMine } from "@/lib/services/procurement/projects";
import { getBuyerIdByUserId } from "@/lib/services/procurement/buyers";
import { projectSummaryViewOf } from "@/lib/services/procurement/views";

export const GET = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  const url = new URL(req.url);
  const status = url.searchParams.get("status") || undefined;
  const page = Number(url.searchParams.get("page") || 1);
  const pageSize = Number(url.searchParams.get("page_size") || 20);

  try {
    const { items, total } = await listMine(getPool(), auth.userId, { status, page, pageSize });
    /** 我的项目列表视图 */
    const projectListViewOf = (rows: typeof items) => ({
      items: rows.map(projectSummaryViewOf),
      total,
      page,
      page_size: pageSize,
    });
    return NextResponse.json(projectListViewOf(items));
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects] list failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "加载项目列表失败，请稍后重试");
  }
});

export const POST = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);

  const rl = checkRateLimit(
    req,
    { windowMs: 10 * 60_000, maxAttempts: 10 },
    () => `procurement-project-create:${auth.userId}`,
  );
  if (rl) return rl;

  try {
    /**
     * 国家行业代理发布：同一个 RFQ 向导发起创建时带 agentBoardId。
     * 代理没有 procurement_buyers，改为通过 partner_accounts.main_user_id +
     * 已生效的 demand_board_grants 判定归属；其余保存/明细/附件/提交接口继续复用。
     */
    const body = await req.json().catch(() => ({})) as { agentBoardId?: unknown };
    const agentBoardId = typeof body.agentBoardId === "string" ? body.agentBoardId.trim() : "";
    if (agentBoardId) {
      const [rows] = await getPool().query(
        `SELECT b.country_code, b.country_name, a.id AS account_id, a.name, a.org, a.email
           FROM demand_boards b
           JOIN demand_board_grants g ON g.board_id = b.id AND g.status = 'active'
           JOIN partner_accounts a ON a.id = g.account_id
          WHERE b.id = ? AND b.status = 'active' AND a.status = 'active'
            AND a.main_user_id = ?
          LIMIT 1`,
        [agentBoardId, auth.userId],
      );
      const board = (rows as Array<{
        country_code: string | null;
        country_name: string | null;
        account_id: number;
        name: string | null;
        org: string | null;
        email: string | null;
      }>)[0];
      if (!board) routeError(403, EC_FORBIDDEN, "没有这个板块的发布权限");
      const org = String(board.org ?? "").trim();
      const buyerName = org && org !== "未填写" ? org : String(board.name ?? "").trim() || "国家行业代理";
      const { projectId, reference } = await createAgentProject(getPool(), {
        accountId: Number(board.account_id),
        boardId: agentBoardId,
        buyerName,
        contactEmail: board.email ? String(board.email) : null,
        country: board.country_name ? String(board.country_name) : null,
        countryCode: board.country_code ? String(board.country_code) : null,
      });
      return NextResponse.json({ id: projectId, reference });
    }

    const buyerId = await getBuyerIdByUserId(getPool(), auth.userId);
    if (!buyerId) {
      routeError(400, EC_INVALID_PARAMS, "请先完善采购主体认证信息");
    }
    const { projectId, reference } = await createProject(getPool(), { buyerId, at: Math.floor(Date.now() / 1000) });
    /** 创建结果视图 */
    const projectCreatedViewOf = (id: number, ref: string) => ({ id, reference: ref });
    return NextResponse.json(projectCreatedViewOf(projectId, reference));
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects] create failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "创建项目失败，请稍后重试");
  }
});

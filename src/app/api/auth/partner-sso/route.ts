/**
 * GET /api/auth/partner-sso?board=...&editId=...
 *
 * 国家行业代理从伙伴门户进入主站 RFQ 向导的登录桥：
 * - 读取伙伴门户的 partner_session（同域部署时浏览器会自动携带）；
 * - 校验会话、有效板块授权、以及 partner_accounts.main_user_id 的主站账号；
 * - 为主站账号签发 refresh cookie 后跳转到同一个主站 /rfq 向导。
 *
 * 不复制任何向导代码：代理看到的就是主站的 ProcurementWizard 本身。
 */
import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getRefreshTokenExpiresAt, signRefreshToken } from "@/lib/services/jwt";
import { setRefreshCookieOnResponse } from "@/lib/utils/auth-cookies-next";

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function GET(req: NextRequest) {
  const partnerToken = req.cookies.get("partner_session")?.value || "";
  if (!partnerToken) return NextResponse.json({ error: "请先登录国家行业代理门户" }, { status: 401 });

  const pool = getPool();
  const [sessions] = await pool.query(
    `SELECT a.id AS account_id, a.main_user_id
       FROM partner_sessions s
       JOIN partner_accounts a ON a.id = s.account_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND a.status = 'active'
      LIMIT 1`,
    [hashToken(partnerToken), Date.now()],
  );
  const account = (sessions as Array<{ account_id: number; main_user_id: number | null }>)[0];
  if (!account) return NextResponse.json({ error: "伙伴门户登录已失效，请重新登录" }, { status: 401 });
  if (!account.main_user_id) {
    return NextResponse.json({ error: "当前代理账号尚未绑定主站账号，无法进入主站发布向导" }, { status: 409 });
  }

  const boardId = (req.nextUrl.searchParams.get("board") || "").trim();
  if (!boardId) return NextResponse.json({ error: "缺少发布板块" }, { status: 400 });

  const [grants] = await pool.query(
    `SELECT b.id
       FROM demand_boards b
       JOIN demand_board_grants g ON g.board_id = b.id AND g.status = 'active'
      WHERE b.id = ? AND b.status = 'active' AND g.account_id = ?
      LIMIT 1`,
    [boardId, account.account_id],
  );
  if ((grants as unknown[]).length === 0) {
    return NextResponse.json({ error: "当前账号没有这个板块的发布权限" }, { status: 403 });
  }

  const [users] = await pool.query(
    "SELECT id, account_status FROM users WHERE id = ? LIMIT 1",
    [account.main_user_id],
  );
  const user = (users as Array<{ id: number; account_status: string | null }>)[0];
  if (!user) return NextResponse.json({ error: "绑定的主站账号不存在" }, { status: 409 });
  if (user.account_status && user.account_status !== "active") {
    return NextResponse.json({ error: "绑定的主站账号当前不可用" }, { status: 403 });
  }

  let editId = "";
  const rawEditId = req.nextUrl.searchParams.get("editId") || "";
  if (rawEditId) {
    if (!/^\d+$/.test(rawEditId)) return NextResponse.json({ error: "无效的需求编号" }, { status: 400 });
    const [owned] = await pool.query(
      `SELECT id FROM procurement_projects
        WHERE id = ? AND source_type = 'partner_agent' AND partner_account_id = ?
          AND partner_board_id = ?
        LIMIT 1`,
      [Number(rawEditId), account.account_id, boardId],
    );
    if ((owned as unknown[]).length === 0) {
      return NextResponse.json({ error: "无权编辑这条需求" }, { status: 403 });
    }
    editId = rawEditId;
  }

  const { token: refreshToken, tokenHash } = signRefreshToken({ uid: account.main_user_id });
  await pool.query(
    "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
    [account.main_user_id, tokenHash, getRefreshTokenExpiresAt()],
  );

  let dest = `/rfq?agentBoard=${encodeURIComponent(boardId)}`;
  if (editId) dest += `&id=${encodeURIComponent(editId)}`;
  // dev 下 req.url 可能被 Next 规范化为 0.0.0.0:3000，会导致浏览器换 host 后
  // SSO 写入的 refresh cookie 不生效；以用户实际访问的 Host 头为准。
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const proto = forwardedProto ? forwardedProto.split(",")[0].trim() : req.nextUrl.protocol.replace(":", "");
  const host = req.headers.get("host") || req.nextUrl.host;
  const response = NextResponse.redirect(new URL(dest, `${proto}://${host}`));
  setRefreshCookieOnResponse(response, refreshToken);
  return response;
}

/**
 * 单篇资料包运营页鉴权
 *
 * @description 使用现有登录账号 + 邮箱允许列表（NOTICE_PACK_OPS_EMAILS，逗号分隔）。
 *              运营页 /ops/notice-packs 与 /api/ops/notice-packs/* 共用这份口径。
 */
import "server-only";
import type { NextRequest } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { routeError } from "@/lib/middleware/route-handler";
import { EC_ACCESS_FORBIDDEN } from "@/shared/constants/api";

export function noticePackOpsEmails(): string[] {
  return String(process.env.NOTICE_PACK_OPS_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export interface NoticePackOpsStaff {
  userId: number;
  email: string;
  label: string;
}

export async function requireNoticePackOps(req: NextRequest): Promise<NoticePackOpsStaff> {
  const auth = await requireUserKeyOrThrow(req);
  const user = await getContext().user.usersRepo.findById(auth.userId);
  const email = String(user?.email || "").trim().toLowerCase();
  if (!email || !noticePackOpsEmails().includes(email)) {
    routeError(403, EC_ACCESS_FORBIDDEN, "无运营权限，请联系管理员配置运营账号");
  }
  return {
    userId: auth.userId,
    email,
    label: String(user?.nickname || user?.display_name || email).trim() || email,
  };
}

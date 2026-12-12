/**
 * GET /api/suppliers/similar?company= — 诊断入口的公司名候选
 *
 * @module app/api/suppliers/similar/route
 * @description 只服务一件事：让用户确认"库里这条是不是贵公司"（规范 N9 的脱敏口径由
 *              repo 的字段白名单 + 本文件的 credit_code 绕码共同保证）。
 *              登录态才可用（诊断本身已收敛为登录后填写），并做用户维度限流，
 *              防止把主数据目录当免费检索接口爬。
 *              响应为裸载荷 `{ list }`，前端读 `res.list`。
 */
import { NextRequest, NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { maskCreditCode } from "@/lib/repos/suppliers/supplier-directory.repo";
import { checkRateLimit } from "@/lib/middleware/rateLimiter";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { EC_INVALID_PARAMS, EC_INTERNAL_ERROR } from "@/shared/constants/api";
import { cityNameOf, provinceNameOf } from "@/lib/services/region-code";

export const GET = withRoute(async (req: NextRequest) => {
  const auth = await requireUserKeyOrThrow(req);
  const rl = checkRateLimit(req, { windowMs: 60_000, maxAttempts: 20 }, () => `sim:${auth.userId}`);
  if (rl) return rl;

  const keyword = new URL(req.url).searchParams.get("company")?.trim() ?? "";
  if (keyword.length < 2) routeError(400, EC_INVALID_PARAMS, "公司名称至少 2 个字符");

  try {
    const rows = await getContext().supplier.directoryRepo.findDiagnosisCandidatesByName(keyword, 5, auth.userId);
    return NextResponse.json({
      list: rows.map((r) => ({
        supplierId: Number(r.id),
        company: r.company ?? "",
        province: provinceNameOf(r.region_code),
        city: cityNameOf(r.region_code),
        establishedAt: r.established_at ?? "",
        legalRep: r.legal_rep ?? "",
        // 只给掩码：足以在"同名不同主体"之间辨认，不足以取走完整信用代码
        creditCodeMasked: maskCreditCode(r.credit_code),
        verified: String(r.info_review_status ?? "") === "reviewed",
        // 认领处理中改为供应商认领表的 EXISTS 派生（supplier.claim_status 已退役，ADR-0017）
        claimPending: Number(r.claim_pending) === 1,
        // 已被其他用户/账户绑定（已在 repo 层排除当前用户），供弹窗提示「该公司已被绑定」
        bound: Number(r.bound) === 1,
        // 绑定在当前用户名下（自己的主体）：诊断写权闸口放行的那类（2026-11-11 一司一份）
        mine: Number(r.mine) === 1,
      })),
    });
  } catch (err) {
    console.error("[suppliers similar GET]", err);
    routeError(500, EC_INTERNAL_ERROR, "查询企业候选失败");
  }
});


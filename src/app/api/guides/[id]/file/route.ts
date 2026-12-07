/**
 * GET /api/guides/[id]/file — 投标指南文件下载
 *
 * @description 公开下载（2026-12-05 决策：指南免费）。文件字节来自 `upload_files`，
 *              不落磁盘目录。只认 `status=1` 的已发布行——草稿行的文件不给下载，
 *              避免后台改稿期间门户放出半成品。
 *
 *              走路由而不是直链静态文件的两个理由：
 *              1) URL 稳定，换版本不用重新提交 sitemap；
 *              2) 将来若要改成「注册后可下载」，只改本文件，页面与链接都不用动。
 */
import { NextRequest, NextResponse } from "next/server";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { getGuideFile } from "@/lib/services/guides";
import { hasPaidGuide } from "@/lib/services/guides/entitlement";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { EC_FORBIDDEN, EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** 与页面同源（revalidate 1h），这里给短缓存，后台替换文件后最多 10 分钟生效 */
export const dynamic = "force-dynamic";

/** 文件名里可能出现中文（guide_title），按 RFC 5987 给 filename* + ASCII 回退 */
function contentDisposition(downloadName: string, fallback: string): string {
  const ascii = downloadName.replace(/[^\x20-\x7e]/g, "_").slice(0, 80) || fallback;
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`;
}

export const GET = withRoute<Ctx>(async (_req: NextRequest, { params }) => {
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的指南 ID");
  }

  const file = await getGuideFile(id);
  if (!file) routeError(404, EC_NOT_FOUND, "指南文件不存在");

  // 付费指南：登录 + 已购才给字节。免费指南（price_cents = 0）直接放行。
  // 订单即权益（paid 才算已购，refunded 自动失效），见 services/guides/entitlement。
  if (file.priceCents > 0) {
    const auth = await requireUserKeyOrThrow(_req);
    const owned = await hasPaidGuide(auth.userId, id);
    if (!owned) routeError(403, EC_FORBIDDEN, "该指南需要购买后下载");
  }

  return new NextResponse(new Uint8Array(file.buffer), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": contentDisposition(file.downloadName, file.filename),
      "Content-Length": String(file.buffer.length),
      // 付费文件必须 private：公共缓存会把已购响应发给下一个人
      "Cache-Control": file.priceCents > 0 ? "private, max-age=0, must-revalidate" : "public, max-age=600",
    },
  });
});

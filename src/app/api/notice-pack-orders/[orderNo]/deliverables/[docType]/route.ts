/**
 * GET /api/notice-pack-orders/:orderNo/deliverables/:docType — 下载已交付的资料
 *
 * @description 仅购买者本人、订单已支付、对应文档已上传时可下载。
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";

function contentDisposition(downloadName: string, fallback: string): string {
  const ascii = downloadName.replace(/[^\x20-\x7e]/g, "_").slice(0, 90) || fallback;
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`;
}

export const GET = withRoute<{ params: Promise<{ orderNo: string; docType: string }> }>(
  async (req, { params }) => {
    const auth = await requireUserKeyOrThrow(req);
    const { orderNo: rawOrderNo, docType } = await params;
    const orderNo = decodeURIComponent(rawOrderNo);
    if (!orderNo || !docType || !/^[a-z_]+$/.test(docType)) {
      routeError(400, EC_INVALID_PARAMS, "无效的下载参数");
    }
    const file = await getContext().payment.noticePackService.getDownload(orderNo, docType, auth.userId);
    if (!file) routeError(404, EC_NOT_FOUND, "文件尚未交付，或当前账号无权下载");

    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": contentDisposition(file.filename, "notice-pack-doc"),
        "Content-Length": String(file.content.length),
        "Cache-Control": "private, no-store",
      },
    });
  },
);

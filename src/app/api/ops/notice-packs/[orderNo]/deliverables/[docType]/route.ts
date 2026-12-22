/**
 * POST /api/ops/notice-packs/:orderNo/deliverables/:docType — 客服上传/替换一份交付文档
 *
 * multipart/form-data: file=<PDF/Word/Excel/PPT/ZIP，最多 30MB>
 */
import { NextResponse } from "next/server";
import { getContext } from "@/lib/db/context";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { requireNoticePackOps } from "@/lib/services/notice-pack/ops-auth";
import { isNoticePackDocType } from "@/shared/constants/notice-pack";
import { NOTICE_PACK_MAX_UPLOAD_BYTES } from "@/lib/services/notice-pack/service";
import { EC_INTERNAL_ERROR, EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";

export const POST = withRoute<{ params: Promise<{ orderNo: string; docType: string }> }>(
  async (req, { params }) => {
    const staff = await requireNoticePackOps(req);
    const { orderNo: raw, docType } = await params;
    const orderNo = decodeURIComponent(raw);
    if (!isNoticePackDocType(docType)) routeError(400, EC_INVALID_PARAMS, "无效的资料类型");

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      routeError(400, EC_INVALID_PARAMS, "上传数据格式错误");
    }
    const file = form.get("file");
    if (!file || typeof file === "string") routeError(400, EC_INVALID_PARAMS, "请选择要上传的文档");
    if (file.size > NOTICE_PACK_MAX_UPLOAD_BYTES) {
      routeError(400, EC_INVALID_PARAMS, "单个文档不得超过 30MB");
    }
    const service = getContext().payment.noticePackService;
    try {
      const content = Buffer.from(await file.arrayBuffer());
      const deliverable = await service.saveDeliverable({
        orderNo,
        docType,
        originalName: file.name || `${docType}.pdf`,
        mimeType: file.type || "application/octet-stream",
        content,
        uploadedBy: staff.userId,
        staffLabel: staff.label,
      });
      const order = await service.getOpsOrder(orderNo);
      return NextResponse.json({ deliverable, order });
    } catch (err) {
      const rawMessage = String((err as Error)?.message || "");
      if (rawMessage.includes("NOTICE_PACK_ORDER_NOT_FOUND") || rawMessage.includes("NOTICE_PACK_DELIVERABLE_NOT_FOUND")) {
        routeError(404, EC_NOT_FOUND, "订单不存在");
      }
      if (rawMessage.includes("NOTICE_PACK_NOT_ASSIGNED")) {
        routeError(409, EC_INVALID_PARAMS, "请先为订单分配客服，再上传交付物");
      }
      if (rawMessage.includes("NOTICE_PACK_ORDER_NOT_WORKABLE")) {
        routeError(409, EC_INVALID_PARAMS, "订单当前状态不可上传（已交付或已退款）");
      }
      if (rawMessage.includes("NOTICE_PACK_FILE_TYPE_INVALID")) {
        routeError(400, EC_INVALID_PARAMS, "仅支持 PDF、Word、Excel、PPT、ZIP 文档");
      }
      if (rawMessage.includes("NOTICE_PACK_FILE_EMPTY")) {
        routeError(400, EC_INVALID_PARAMS, "文件为空，请重新选择");
      }
      if (rawMessage.includes("NOTICE_PACK_FILE_TOO_LARGE")) {
        routeError(400, EC_INVALID_PARAMS, "单个文档不得超过 30MB");
      }
      console.error("[notice-pack] 上传交付文档失败:", rawMessage, (err as Error)?.stack);
      routeError(500, EC_INTERNAL_ERROR, "上传失败，请稍后重试");
    }
  },
);

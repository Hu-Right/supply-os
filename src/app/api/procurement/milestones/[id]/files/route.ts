/**
 * POST /api/procurement/milestones/[id]/files — 供应商上传履约节点证据
 *
 * 字节复用 upload_files 与附件回文件路由；节点提交验收后证据冻结。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INVALID_PARAMS,
  EC_NOT_FOUND,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import { addContractMilestoneFile } from "@/lib/services/procurement/contracts";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const id = Number((await params).id);
  if (!Number.isFinite(id) || id <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的履约节点 ID");
  }
  const contentType = req.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) {
    routeError(400, EC_INVALID_PARAMS, "请使用 multipart/form-data 格式上传");
  }
  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  if (!file) routeError(400, EC_INVALID_PARAMS, "请选择要上传的文件");
  const result = await addContractMilestoneFile(getPool(), {
    milestoneId: id,
    userId: auth.userId,
    filename: file.name,
    contentType: file.type,
    buffer: Buffer.from(await file.arrayBuffer()),
  });
  if (!result.ok) {
    switch (result.reason) {
      case "not_found":
        routeError(404, EC_NOT_FOUND, "履约节点不存在");
        break;
      case "forbidden":
        routeError(403, EC_FORBIDDEN, "只有中选供应商可以上传履约证据");
        break;
      case "state_invalid":
        routeError(409, EC_RFQ_STATE_INVALID, "仅接受中且尚未提交验收的节点可补充证据");
        break;
      case "too_many":
        routeError(409, EC_RFQ_STATE_INVALID, "每个履约节点最多上传 8 个证据文件");
        break;
      case "too_large":
        routeError(400, EC_INVALID_PARAMS, "单个文件不能超过 20MB");
        break;
      default:
        routeError(400, EC_INVALID_PARAMS, "不支持的文件格式");
    }
  }
  return NextResponse.json({ id: result.id, fileUrl: result.fileUrl });
});

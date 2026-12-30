/**
 * /api/procurement/projects/[id]/file-pack — 采购文件包下载（归属人）
 *
 * doc=package              采购文件包 ZIP（平台规则、响应格式、已保存附件）
 * doc=procurement_file     采购文件主体（平台规则版）.docx
 * doc=bid_format           投标文件格式与声明模板.docx
 * doc=requirement_template 采购需求说明书 / 技术规格书（模板）.docx
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INVALID_PARAMS,
  EC_RFQ_NOT_FOUND,
} from "@/shared/constants/api";
import { getProjectBundle, isProjectOwnedBy } from "@/lib/services/procurement/projects";
import {
  buildFilePackZip,
  buildGeneratedPlatformDocs,
  buildRequirementSpecTemplate,
  filePackDataOf,
  type FilePackDoc,
} from "@/lib/services/procurement/platform-file-pack";
import {
  GENERATED_BID_FORMAT_KIND,
  GENERATED_PROCUREMENT_FILE_KIND,
  isGeneratedProcurementKind,
} from "@/shared/constants/procurement-attachments";
import { getProcurementFile } from "@/lib/services/file-upload";

export const runtime = "nodejs";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

interface Ctx {
  params: Promise<{ id: string }>;
}

function download(buffer: Buffer, filename: string, contentType: string): NextResponse {
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Content-Length": String(buffer.length),
      "Cache-Control": "private, no-store",
    },
  });
}

async function attachmentBytes(att: { file_key: string; filename: string; kind: string }): Promise<FilePackDoc | null> {
  const file = await getProcurementFile(String(att.file_key));
  if (!file) return null;
  return {
    kind: String(att.kind),
    filename: String(att.filename),
    contentType: file.contentType,
    buffer: file.buffer,
  };
}

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }
  const pool = getPool();
  if (!(await isProjectOwnedBy(pool, projectId, auth.userId))) {
    routeError(403, EC_FORBIDDEN, "无权查看此项目的采购文件包");
  }
  const bundle = await getProjectBundle(pool, projectId);
  if (!bundle) routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");

  const status = String(bundle.project.status ?? "");
  const isEditing = status === "draft" || status === "need_info";
  const targetVersion = Number(bundle.project.version_no) + (isEditing ? 1 : 0);
  const attachments = bundle.attachments.filter((a) => (
    Number(a.version_no) === (isEditing ? 0 : Number(bundle.project.version_no))
  ));
  const data = filePackDataOf({
    project: bundle.project,
    buyerOrgName: bundle.buyerOrgName,
    qaDeadlineAt: bundle.qaDeadlineAt,
    attachments: attachments.map((a) => ({ kind: String(a.kind), filename: String(a.filename) })),
    versionNo: targetVersion,
  });
  const freshDocs = await buildGeneratedPlatformDocs(data);
  const doc = req.nextUrl.searchParams.get("doc") || "package";

  if (doc === "requirement_template") {
    const buffer = await buildRequirementSpecTemplate(data);
    return download(buffer, "采购需求说明书（模板）.docx", DOCX_MIME);
  }

  const stored = new Map<string, FilePackDoc>();
  if (!isEditing) {
    for (const att of attachments) {
      if (!isGeneratedProcurementKind(String(att.kind))) continue;
      const f = await attachmentBytes({
        file_key: String(att.file_key),
        filename: String(att.filename),
        kind: String(att.kind),
      });
      if (f) stored.set(f.kind, f);
    }
  }

  if (doc === "procurement_file" || doc === "bid_format") {
    const kind = doc === "procurement_file" ? GENERATED_PROCUREMENT_FILE_KIND : GENERATED_BID_FORMAT_KIND;
    const chosen = stored.get(kind) ?? freshDocs.find((d) => d.kind === kind);
    if (!chosen) routeError(404, EC_RFQ_NOT_FOUND, "文件不存在");
    return download(chosen.buffer, chosen.filename, chosen.contentType || DOCX_MIME);
  }

  if (doc !== "package") {
    routeError(400, EC_INVALID_PARAMS, "不支持的文件包类型");
  }

  const generated = freshDocs.map((d) => stored.get(d.kind) ?? d);
  const uploaded: FilePackDoc[] = [];
  for (const att of attachments) {
    if (isGeneratedProcurementKind(String(att.kind))) continue;
    const f = await attachmentBytes({
      file_key: String(att.file_key),
      filename: String(att.filename),
      kind: String(att.kind),
    });
    if (f) uploaded.push(f);
  }
  const zip = await buildFilePackZip({
    docs: generated,
    attachments: uploaded,
    reference: String(bundle.project.reference ?? ""),
    versionNo: targetVersion,
    title: String(bundle.project.title_zh ?? ""),
  });
  return download(zip, `采购文件包_${String(bundle.project.reference ?? projectId)}.zip`, "application/zip");
});

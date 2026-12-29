/**
 * GET /api/procurement/attachment-files/[filename] — 需求附件回文件（归属人）
 *
 * @module app/api/procurement/attachment-files/[filename]/route
 * @description 文件名 attach_<projectId>_<uid>_<ts>.<ext>，按项目归属（buyers.user_id）
 *              鉴权。草稿附件仅采购方可见；已发布需求的需求附件对登录供应商开放，
 *              以便供应商下载图纸/技术需求书/BOM/样品等报价必需文件。
 *              中标合同的履约证据仅对采购方与对应中选供应商开放（即使需求已关闭）。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_INVALID_PARAMS, EC_NOT_FOUND } from "@/shared/constants/api";
import { PROCUREMENT_FILE_FILENAME_RE, getProcurementFile } from "@/lib/services/file-upload";
import type { RowDataPacket } from "mysql2/promise";

interface Ctx {
  params: Promise<{ filename: string }>;
}

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { filename } = await params;
  if (!PROCUREMENT_FILE_FILENAME_RE.test(filename)) {
    routeError(400, EC_INVALID_PARAMS, "非法的文件名");
  }
  const projectId = Number(filename.split("_")[1]);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "非法的文件名");
  }
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT p.status, b.user_id, a.id AS attachment_id
       FROM procurement_projects_effective p
       JOIN procurement_buyers b ON b.id = p.buyer_id
       LEFT JOIN procurement_attachments a ON a.project_id = p.id AND a.file_key = ?
      WHERE p.id = ? LIMIT 1`,
    [filename, projectId],
  );
  const row = (rows as RowDataPacket[])[0] as
    | { status: string; user_id: number; attachment_id: number | null }
    | undefined;
  if (!row) routeError(404, EC_NOT_FOUND, "文件不存在");
  const isOwner = Number(row.user_id) === auth.userId;
  const isPublishedAttachment = row.status === "published" && row.attachment_id != null;
  if (!isOwner && !isPublishedAttachment) {
    const [milestoneFiles] = await pool.query(
      `SELECT 1
         FROM procurement_milestone_files f
         JOIN procurement_contract_milestones m ON m.id = f.milestone_id
         JOIN procurement_contracts c ON c.id = m.contract_id
         JOIN users u ON u.id = ? AND u.supplier_link_status = 'verified'
        WHERE f.file_key = ? AND c.project_id = ? AND c.supplier_id = u.supplier_id
        LIMIT 1`,
      [auth.userId, filename, projectId],
    );
    if ((milestoneFiles as unknown[]).length === 0) {
      routeError(404, EC_NOT_FOUND, "文件不存在");
    }
  }
  const file = await getProcurementFile(filename);
  if (!file) routeError(404, EC_NOT_FOUND, "文件不存在");

  return new NextResponse(new Uint8Array(file.buffer), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
});

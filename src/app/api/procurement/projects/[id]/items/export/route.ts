/**
 * GET /api/procurement/projects/[id]/items/export — 导出当前采购清单
 *
 * @module app/api/procurement/projects/[id]/items/export/route
 * @description 导出与导入模板同列的 xlsx，供采购方线下批量修改后再导入。
 *              只导出当前草稿/待补充项目；提交后版本已冻结，不再走此入口。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError } from "@/lib/middleware/route-handler";
import { EC_FORBIDDEN, EC_INVALID_PARAMS, EC_RFQ_NOT_FOUND } from "@/shared/constants/api";
import { getProjectBundle, isProjectOwnedBy } from "@/lib/services/procurement/projects";
import { buildXlsx } from "@/lib/services/procurement/xlsx-export";

interface Ctx {
  params: Promise<{ id: string }>;
}

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }

  const pool = getPool();
  if (!(await isProjectOwnedBy(pool, projectId, auth.userId))) {
    routeError(403, EC_FORBIDDEN, "无权导出此项目");
  }
  const bundle = await getProjectBundle(pool, projectId);
  if (!bundle) routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");

  const lotById = new Map<number, Record<string, unknown>>();
  for (const lot of bundle.lots) lotById.set(Number(lot.id), lot as Record<string, unknown>);

  const headers = [
    "标包", "标包名称", "投标范围说明", "资质要求", "交付天数", "交付说明",
    "评标方式", "评标说明", "产品/服务名称", "规格/技术要求", "数量", "单位",
  ];
  const s = (value: unknown): string => (value == null ? "" : String(value));
  const rows = (bundle.items as Array<Record<string, unknown>>).map((item) => {
    const lot = item.lot_id == null ? null : lotById.get(Number(item.lot_id));
    return [
      s(lot?.lot_no),
      s(lot?.title),
      s(lot?.scope_note),
      s(lot?.qualification_requirements),
      lot?.delivery_days == null ? "" : Number(lot.delivery_days),
      s(lot?.delivery_note),
      s(lot?.award_method),
      s(lot?.award_note),
      s(item.name_zh),
      s(item.spec),
      item.quantity == null ? "" : Number(item.quantity),
      s(item.qty_unit),
    ];
  });

  const buffer = await buildXlsx({ name: "采购明细", headers, rows });
  const reference = String(bundle.project.reference ?? `P${projectId}`).replace(/[\\/:*?"<>|\s]+/g, "_");
  const filename = `采购清单-${reference}.xlsx`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
});

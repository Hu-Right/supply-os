/**
 * /api/procurement/projects/[id] — 项目详情 / 编辑 / 删除
 *
 * @module app/api/procurement/projects/[id]/route
 * @description GET = 详情（owner 全量：明细/附件/核验时间线/授权状态；非 owner 仅 published
 *              且按 F02 分级授权裁剪）；PATCH = 编辑（仅 draft/need_info，只改传入字段）；
 *              DELETE = 删除草稿（物理）/ 从我的列表移除已关闭项目（软隐藏 removed_ts）。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError, RouteError } from "@/lib/middleware/route-handler";
import { EC_FORBIDDEN, EC_INTERNAL_ERROR, EC_INVALID_PARAMS, EC_RFQ_NOT_FOUND, EC_RFQ_STATE_INVALID } from "@/shared/constants/api";
import { getProjectBundle, getProjectRevisionBundle, isProjectOwnedBy, removeProject, updateProject } from "@/lib/services/procurement/projects";
import { projectDetailViewOf } from "@/lib/services/procurement/views";
import {
  PROCUREMENT_BACKGROUND_MAX_LENGTH,
  PROCUREMENT_USAGE_ENV_MAX_LENGTH,
} from "@/shared/constants/procurement-text-limits";

interface Ctx {
  params: Promise<{ id: string }>;
}

export const GET = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }

  // 可选登录：未登录只能看已发布需求
  const userId = await requireUserKeyOrThrow(req)
    .then((a) => a.userId)
    .catch(() => null);

  const pool = getPool();
  const bundle = await getProjectBundle(pool, projectId);
  if (!bundle) routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
  const isOwner = userId != null && (await isProjectOwnedBy(pool, projectId, userId));
  if (!isOwner && bundle.project.status !== "published") {
    routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
  }

  // 公开面读确认版本快照：发布后供应商看到的不是可变的草稿表。
  const viewBundle = !isOwner && bundle.project.status === "published"
    ? (await getProjectRevisionBundle(pool, projectId)) ?? bundle
    : bundle;

  /** 项目详情视图（owner 全量 / 公开裁剪） */
  const projectDetailPublicViewOf = (b: typeof viewBundle) => projectDetailViewOf(b, {
    isOwner,
    viewerUserId: userId,
  });
  return NextResponse.json(projectDetailPublicViewOf(viewBundle));
});

export const PATCH = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求体非法 JSON");
  }

  const pool = getPool();
  if (!(await isProjectOwnedBy(pool, projectId, auth.userId))) {
    routeError(403, EC_FORBIDDEN, "无权操作此项目");
  }

  try {
    const result = await updateProject(pool, { projectId, fields: body });
    if (!result.ok) {
      if (result.reason === "not_found") routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
      if (result.reason === "invalid_method") routeError(400, EC_INVALID_PARAMS, "采购方式暂仅支持询价（RFQ）");
      if (result.reason === "text_too_long") {
        const message = (result.fields ?? []).map((field) => (
          field === "background"
            ? `项目背景/采购目的最多 ${PROCUREMENT_BACKGROUND_MAX_LENGTH} 字`
            : `使用环境/工况最多 ${PROCUREMENT_USAGE_ENV_MAX_LENGTH} 字`
        )).join("；");
        routeError(400, EC_INVALID_PARAMS, `保存失败：${message}`);
      }
      routeError(409, EC_RFQ_STATE_INVALID, "仅草稿或待补充状态可编辑");
    }
    // 一个字段都没命中 → 视为客户端契约错误（防止再次出现"静默丢字段"）
    if (result.changed === 0) routeError(400, EC_INVALID_PARAMS, "没有可更新的需求字段");
    /** 编辑结果视图 */
    const projectPatchedViewOf = (changed: number) => ({ changed });
    return NextResponse.json(projectPatchedViewOf(result.changed));
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects/[id]] patch failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "保存失败，请稍后重试");
  }
});

/**
 * DELETE = 用户侧从我的列表移除（仅 owner，一律软隐藏 removed_ts）。
 *
 * 口径：
 *  · draft / closed → 软隐藏（removed_ts），业务行、附件、核验与对账留痕全部保留；
 *  · 其余状态 409：已冻结版本/已对外发布的单子只能「撤回」，不能删除；
 *  · 后台管理员硬删走 /api/v1/procurement-review/:id（补全级联 + 审计）。
 * 响应 outcome=hidden。
 */
export const DELETE = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }

  try {
    const result = await removeProject(getPool(), { projectId, userId: auth.userId });
    if (!result.ok) {
      switch (result.reason) {
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
          break;
        case "forbidden":
          routeError(403, EC_FORBIDDEN, "无权操作此项目");
          break;
        default:
          routeError(409, EC_RFQ_STATE_INVALID, "仅草稿或已关闭项目可从列表移除");
      }
    }
    /** 删除/移除结果视图 */
    const projectRemovedViewOf = (outcome: "hidden") => ({ outcome });
    return NextResponse.json(projectRemovedViewOf(result.outcome));
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects/[id]] delete failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "删除失败，请稍后重试");
  }
});

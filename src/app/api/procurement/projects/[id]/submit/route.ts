/**
 * POST /api/procurement/projects/[id]/submit — 提交 = 确认最终版本（七步流程第 2/3 步）
 *
 * @module app/api/procurement/projects/[id]/submit/route
 * @description 冻结 revision 快照（主表+明细+附件清单）→ version_no+1 → submitted。
 *              提交后本页授权书按新版本重新生成，流程进入第 4/5 步（签署）与第 6 步（核验）。
 *              前置：采购主体须已认证（2026-11-14 资格前置，与发布闸同口径）——
 *              未认证直接拦在提交，不再等到审核通过才打回。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { requireUserKeyOrThrow } from "@/lib/middleware/auth";
import { withRoute, routeError, RouteError } from "@/lib/middleware/route-handler";
import {
  EC_FORBIDDEN,
  EC_INTERNAL_ERROR,
  EC_INVALID_PARAMS,
  EC_RFQ_AUTHORIZATION_REQUIRED,
  EC_RFQ_NOT_FOUND,
  EC_RFQ_STATE_INVALID,
} from "@/shared/constants/api";
import { getProjectBundle, isProjectOwnedBy, submitProject } from "@/lib/services/procurement/projects";
import { runAutoReview } from "@/lib/services/procurement/reviews";
import { buildGeneratedPlatformDocs, filePackDataOf } from "@/lib/services/procurement/platform-file-pack";
import {
  PROCUREMENT_BACKGROUND_MAX_LENGTH,
  PROCUREMENT_USAGE_ENV_MAX_LENGTH,
} from "@/shared/constants/procurement-text-limits";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** 提交缺项字段 → 用户可读名称（与 F02 页面 `*` 文案一致） */
const SUBMIT_FIELD_LABELS: Record<string, string> = {
  title: "项目名称（中文）",
  purpose: "采购性质",
  object_types: "采购对象",
  category: "采购品类",
  delivery_country: "交付国家",
  delivery_city: "交付城市",
  quote_deadline: "报价截止时间",
  authorize_publish: "发布授权",
  items: "采购明细",
  background: "项目背景 / 采购目的",
  usage_env: "使用环境 / 工况",
  rfq_scope: "RFQ 仅适用于货物或标准服务",
  deadline_passed: "报价截止时间必须晚于当前时间",
  currency: "预算币种",
  payment_terms: "付款条件",
  supplier_quals: "供应商资格要求",
  item_spec: "明细规格 / 技术要求",
  item_quantity: "明细数量必须大于 0",
  item_unit: "明细单位",
  lots: "标包与明细归属不完整",
  max_price_over_budget: "最高限价不能高于预算金额",
};

export const POST = withRoute<Ctx>(async (req: NextRequest, { params }) => {
  const auth = await requireUserKeyOrThrow(req);
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isFinite(projectId) || projectId <= 0) {
    routeError(400, EC_INVALID_PARAMS, "无效的项目 ID");
  }

  const pool = getPool();
  if (!(await isProjectOwnedBy(pool, projectId, auth.userId))) {
    routeError(403, EC_FORBIDDEN, "无权操作此项目");
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const listConsistencyConfirmed = body.listConsistencyConfirmed === true;

  try {
    // 平台规则版/响应格式按当前项目数据和本次要提交的版本生成，随提交快照冻结。
    const bundle = await getProjectBundle(pool, projectId);
    if (!bundle) routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
    const generatedDocs = await buildGeneratedPlatformDocs(filePackDataOf({
      project: bundle.project,
      buyerOrgName: bundle.buyerOrgName,
      qaDeadlineAt: bundle.qaDeadlineAt,
      attachments: bundle.attachments
        .filter((a) => Number(a.version_no) === 0)
        .map((a) => ({ kind: String(a.kind), filename: String(a.filename) })),
      versionNo: Number(bundle.project.version_no) + 1,
    }));
    const result = await submitProject(pool, {
      projectId,
      confirmedBy: auth.userId,
      listConsistencyConfirmed,
      generatedDocs,
    });
    if (!result.ok) {
      switch (result.reason) {
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
          break;
        case "consistency_required":
          routeError(400, EC_INVALID_PARAMS, "请先确认采购清单附件为最终版本");
          break;
        case "missing_purchase_list":
          routeError(400, EC_INVALID_PARAMS, "提交前必须至少上传一份“采购清单”附件");
          break;
        case "missing_procurement_file":
          routeError(
            400,
            EC_INVALID_PARAMS,
            "提交前必须至少上传一份“采购文件 / 需求说明书”或“技术规格书”附件",
          );
          break;
        case "buyer_not_verified":
          // 与发布闸同一错误码（44005）：同一失败条件在提交/发布两处口径一致，前端归类不变。
          // 资格校验前移的意义就在这句提示——别再让用户签完授权书、等完审核才被打回。
          routeError(
            403,
            EC_RFQ_AUTHORIZATION_REQUIRED,
            "采购主体尚未通过身份认证，不能提交需求。请先在「设置 → 采购主体认证」完成认证（可先保存草稿）。",
          );
          break;
        case "missing_fields":
          routeError(
            400,
            EC_INVALID_PARAMS,
            "提交前请补全：" +
              (result.fields ?? []).map((field) => SUBMIT_FIELD_LABELS[field] ?? field).join("、"),
          );
          break;
        case "text_too_long":
          routeError(
            400,
            EC_INVALID_PARAMS,
            "提交前请精简：" +
              (result.fields ?? []).map((field) => (
                field === "background"
                  ? `项目背景/采购目的最多 ${PROCUREMENT_BACKGROUND_MAX_LENGTH} 字`
                  : `使用环境/工况最多 ${PROCUREMENT_USAGE_ENV_MAX_LENGTH} 字`
              )).join("；"),
          );
          break;
        case "duplicate_linked": {
          const duplicate = result.duplicate;
          routeError(
            409,
            EC_RFQ_STATE_INVALID,
            `该需求与已有需求 ${duplicate?.reference ?? ""} 属于同一采购主体、同一主品目、同一报价截止时间，已关联到该需求，不会重复提交或发布`,
            {
              reason: "duplicate_requirement",
              duplicateProjectId: duplicate?.id ?? null,
              duplicateReference: duplicate?.reference ?? null,
            },
          );
          break;
        }
        default:
          routeError(409, EC_RFQ_STATE_INVALID, "当前状态不可提交");
      }
    }
    /** 提交结果视图 */
    const projectSubmittedViewOf = (status: string, versionNo: number, reference: string) => ({
      status,
      versionNo,
      reference,
    });
    // 流程第 3 步后半：提交后立即跑系统自动初审（F04 九项），留痕供核验后台与采购方查看。
    // best-effort：初审失败不阻断提交（核验后台仍可人工补审），但必须留日志。
    try {
      await runAutoReview(pool, projectId, result.versionNo);
    } catch (reviewErr) {
      console.warn("[api/procurement/projects/[id]/submit] auto review failed:", (reviewErr as Error).message);
    }
    return NextResponse.json(projectSubmittedViewOf(result.status, result.versionNo, result.reference));
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/projects/[id]/submit] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "提交失败，请稍后重试");
  }
});

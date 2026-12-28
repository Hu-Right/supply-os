/**
 * POST /api/procurement/review-callback — 评审后台回写核验结论（服务间 HMAC）
 *
 * @module app/api/procurement/review-callback/route
 * @description 七步流程第 6 步入口：approved 必须依次过发布闸（当前版本授权书 verified →
 *              采购主体 verified → 采购方已授权发布 → 报价截止时间非空 → 自动初审未否决）
 *              → published + 搜索投影 + tender + 守护登记（同事务）；rejected → need_info
 *              （理由≥10 字）。幂等以 `procurement_reviews.callback_id` 唯一键为事实：
 *              同一 X-Review-Request-Id 重复投递回放首次结论（含 tenderNo）；版本冲突 409，
 *              绝不覆盖用户改稿。
 */
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { withRoute, routeError, RouteError } from "@/lib/middleware/route-handler";
import { checkRateLimit } from "@/lib/middleware/rateLimiter";
import { extractClientIp } from "@/lib/utils/ip";
import {
  EC_FORBIDDEN,
  EC_INTERNAL_ERROR,
  EC_INVALID_PARAMS,
  EC_RFQ_AUTHORIZATION_REQUIRED,
  EC_RFQ_NOT_FOUND,
  EC_RFQ_PUBLISH_BLOCKED,
  EC_RFQ_REASON_REQUIRED,
  EC_RFQ_STATE_INVALID,
  EC_RFQ_VERSION_CONFLICT,
} from "@/shared/constants/api";
import { verifyCallbackRequest } from "@/lib/services/procurement/callback-auth";
import { applyReviewDecision, type PublishBlocker } from "@/lib/services/procurement/tender";

/** 发布闸未通过项 → 可行动文案（给评审后台看，最终会进日志/告警） */
const BLOCKED_MESSAGE: Record<PublishBlocker, string> = {
  authorization: "授权书未签署或未通过核验，不能发布（按需求编号 + 版本绑定）",
  buyer: "采购主体尚未通过身份认证，不能正式发布",
  authorize_publish: "采购方未勾选「授权云境OS发布给供应商」，不能发布；请退回补充该授权",
  deadline: "缺少报价截止时间，不能发布；请退回补充截止时间（否则需求发布后无法自动过期）",
  auto_review: "自动初审结论为「需补充/风险」，不能直接发布；如需推翻须提交 overrideReason（≥10 字）",
  override_reason: "推翻自动初审结论须填写不少于 10 字的说明",
  method_not_available: "采购方式不在当前开放集内，不能发布；请先修正方式（feasibility 复核）",
  tender_config_invalid: "采购规则配置不完整：方案征集（RFP）发布前必须冻结合法的评分模板（维度权重闭合、门槛线合法）",
  content_hash: "该版本缺少提交冻结快照或内容哈希，不能发布；请退回后重新提交",
  duplicate_requirement: "该需求与同一采购主体、同一主品目、同一报价截止时间的已有需求重复，不能重复投影为公告；请撤回或退回重复需求",
  publish_mode_not_available: "RFQ 当前仅支持公开询价，定向发布不可用；请改回公开后重试",
};


export const POST = withRoute(async (req: NextRequest) => {
  const secret = process.env.RFQ_REVIEW_CALLBACK_SECRET || "";
  if (!secret) routeError(503, EC_INTERNAL_ERROR, "审核回调未配置密钥");

  const rl = checkRateLimit(
    req,
    { windowMs: 60_000, maxAttempts: 120 },
    () => `procurement-review-callback:${extractClientIp(req)}`,
  );
  if (rl) return rl;

  const rawBody = await req.text();
  const nowSec = Math.floor(Date.now() / 1000);
  const auth = verifyCallbackRequest({
    secret,
    timestamp: Number(req.headers.get("x-review-timestamp") || 0),
    signature: req.headers.get("x-review-signature") || "",
    rawBody,
    nowSec,
  });
  if (!auth.ok) routeError(403, EC_FORBIDDEN, `回调签名校验失败（${auth.reason}）`);

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    routeError(400, EC_INVALID_PARAMS, "请求体非法 JSON");
  }
  const projectId = Number(body.projectId ?? 0);
  const version = Number(body.version ?? 0);
  // 严格枚举：旧实现把任何非 "approved" 值都当 rejected，后台把 "approve"/"PASS" 写成
  // 别的拼写时需求会被静默退回。这里直接 400，让拼写错误在联调期暴露。
  const rawDecision = String(body.decision ?? "").trim().toLowerCase();
  if (rawDecision !== "approved" && rawDecision !== "rejected") {
    routeError(400, EC_INVALID_PARAMS, "decision 必须是 approved 或 rejected");
  }
  const decision = rawDecision as "approved" | "rejected";
  const reason = body.reason == null ? null : String(body.reason);
  const reviewerRef = body.reviewerRef == null ? null : String(body.reviewerRef);
  const stageRaw = String(body.stage ?? "");
  if (stageRaw !== "initial" && stageRaw !== "final") {
    routeError(400, EC_INVALID_PARAMS, "必须提供 stage：initial（初审）或 final（复核）");
  }
  const checklist = body.checklist && typeof body.checklist === "object"
    ? body.checklist as Record<string, unknown>
    : null;
  const overrideAutoReview = body.overrideAutoReview === true;
  const overrideReason = body.overrideReason == null ? null : String(body.overrideReason);
  // 方式复核（F06 feasibility，设计稿 §4.4）：correctedMethod 非法值在服务层按无效载荷忽略
  const feasibilityRaw = (body.feasibility ?? null) as Record<string, unknown> | null;
  const feasibility =
    feasibilityRaw && typeof feasibilityRaw === "object"
      ? {
          result: feasibilityRaw.result == null ? null : String(feasibilityRaw.result),
          correctedMethod: feasibilityRaw.correctedMethod == null ? null : String(feasibilityRaw.correctedMethod),
          reviewer: feasibilityRaw.reviewer == null ? null : String(feasibilityRaw.reviewer),
        }
      : undefined;
  const callbackId = String(req.headers.get("x-review-request-id") || "").slice(0, 64);
  if (!Number.isFinite(projectId) || projectId <= 0) routeError(400, EC_INVALID_PARAMS, "缺少 projectId");
  if (!Number.isFinite(version) || version <= 0) routeError(400, EC_INVALID_PARAMS, "缺少 version");
  if (!callbackId) routeError(400, EC_INVALID_PARAMS, "缺少 X-Review-Request-Id");

  try {
    const result = await applyReviewDecision(getPool(), {
      projectId,
      version,
      decision,
      reason,
      reviewerRef,
      stage: stageRaw,
      checklist,
      callbackId,
      overrideAutoReview,
      overrideReason,
      feasibility,
      at: nowSec,
    });
    if (!result.ok) {
      switch (result.reason) {
        case "not_found":
          routeError(404, EC_RFQ_NOT_FOUND, "项目不存在");
          break;
        case "version_conflict":
          routeError(409, EC_RFQ_VERSION_CONFLICT, "版本已变化（用户已改稿），请刷新队列后重试");
          break;
        case "reason_required":
          routeError(400, EC_RFQ_REASON_REQUIRED, "退回必须填写不少于 10 字的理由");
          break;
        case "same_reviewer":
          routeError(409, EC_RFQ_STATE_INVALID, "初审与复核不能为同一名审核员，请由另一名审核员复核");
          break;
        case "initial_required":
          routeError(409, EC_RFQ_STATE_INVALID, "该版本尚未完成平台初审，不能直接复核发布");
          break;
        case "checklist_required":
          routeError(400, EC_INVALID_PARAMS, "审核通过前必须逐项确认九项审核清单");
          break;
        case "hash_mismatch":
          routeError(409, EC_RFQ_STATE_INVALID, "送审内容已发生变化，与提交冻结的内容哈希不一致，请退回后重新提交");
          break;
        case "authorization_required":
          routeError(403, EC_RFQ_AUTHORIZATION_REQUIRED, BLOCKED_MESSAGE.authorization);
          break;
        case "buyer_not_verified":
          routeError(403, EC_RFQ_AUTHORIZATION_REQUIRED, BLOCKED_MESSAGE.buyer);
          break;
        case "publish_blocked":
          routeError(
            409,
            EC_RFQ_PUBLISH_BLOCKED,
            BLOCKED_MESSAGE[result.blockedBy ?? "authorization"],
          );
          break;
        default:
          routeError(409, EC_RFQ_STATE_INVALID, "当前状态不接受该审核结论");
      }
    }
    /** 核验结论视图：duplicate=true 表示同一回调键的重复投递，字段与首次一致 */
    const reviewDecisionViewOf = (r: Extract<typeof result, { ok: true }>) => ({
      status: r.status,
      version: r.version,
      duplicate: r.duplicate === true,
      ...(r.tenderNo ? { tenderNo: r.tenderNo } : {}),
    });
    return NextResponse.json(reviewDecisionViewOf(result));
  } catch (err) {
    if (err instanceof RouteError) throw err;
    console.warn("[api/procurement/review-callback] failed:", (err as Error).message);
    routeError(500, EC_INTERNAL_ERROR, "核验结论回写失败，请稍后重试");
  }
});

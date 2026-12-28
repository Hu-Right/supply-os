/**
 * 采购核验 / 延期动作的契约层
 *
 * @module lib/services/procurement/tender-types
 * @description 从 tender.ts 拆出：发布结论、发布闸未通过项、核验入参与结果、
 *              延期结果。纯类型，不含数据库访问。
 */
export type PublishDecision = "approved" | "rejected";

/** 发布闸未通过项（顺序即判定顺序） */
export type PublishBlocker =
  | "authorization"
  | "buyer"
  | "authorize_publish"
  | "deadline"
  | "auto_review"
  | "override_reason"
  | "method_not_available"
  | "tender_config_invalid"
  | "content_hash"
  | "duplicate_requirement"
  | "publish_mode_not_available";

export interface ReviewDecisionInput {
  projectId: number;
  version: number;
  decision: PublishDecision;
  /** 退回时必填（≥10 字）：需补充什么 */
  reason?: string | null;
  reviewerRef?: string | null;
  /** 平台两级审核：initial=初审，final=复核 */
  stage: "initial" | "final";
  /** 平台审核九项清单；stage 存在时，通过前必须全部为 true */
  checklist?: Record<string, unknown> | null;
  /** 回调幂等键（X-Review-Request-Id） */
  callbackId: string;
  /** 推翻自动初审否决结论（need_info/risk）时置 true，并给出 ≥10 字说明 */
  overrideAutoReview?: boolean;
  overrideReason?: string | null;
  /**
   * 方式复核（F06 feasibility 阶段，设计稿 §4.4）：核验员可在发布前修正采购方式。
   * correctedMethod 与项目当前方式不同且 ∈ 开放集时，同事务改写 method 并落判定留痕。
   */
  feasibility?: {
    result?: string | null;
    correctedMethod?: string | null;
    reviewer?: string | null;
  };
  at?: number;
}

export type ReviewDecisionResult =
  | { ok: true; status: string; version: number; tenderNo?: string; duplicate?: boolean }
  | {
      ok: false;
      reason:
        | "not_found"
        | "version_conflict"
        | "illegal_transition"
        | "reason_required"
        | "authorization_required"
        | "buyer_not_verified"
        | "callback_dup_conflict"
        | "same_reviewer"
        | "initial_required"
        | "checklist_required"
        | "hash_mismatch"
        | "publish_blocked";
      /** publish_blocked 时指出具体未通过项，供调用方给出可行动文案 */
      blockedBy?: PublishBlocker;
    };

export type ExtendDeadlineResult =
  | { ok: true; tenderId: number; oldDeadlineAt: number; newDeadlineAt: number }
  | {
      ok: false;
      reason: "not_found" | "invalid_deadline" | "not_published" | "method_not_allowed";
    };

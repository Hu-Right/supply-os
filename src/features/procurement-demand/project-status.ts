/**
 * 采购需求对外展示状态。
 *
 * 数据库里 published 在报价截止后仍可能保留（等待评审/定标），closed 又包含
 * 撤回、到期、授标、无授标等原因。直接展示 status 会把“仍在报价”和“已到期”
 * 混成“已发布”，也会把撤回和关闭混成“已关闭”。所有面向用户的列表/详情统一
 * 通过本函数派生展示状态，底层状态机仍以服务端为准。
 */
import type { ProjectSummary } from "./api";

export type DisplayProjectStatus =
  | "draft"
  | "submitted"
  | "need_info"
  | "under_review"
  | "approved"
  | "published"
  | "withdrawn"
  | "expired"
  | "closed";

type StatusSource = Pick<ProjectSummary, "status" | "closeReason" | "quoteDeadlineAt">;

export const PROJECT_STATUS_BADGE_CLASS: Record<DisplayProjectStatus, string> = {
  draft: "bg-secondary-100 text-secondary-600",
  submitted: "bg-sky-100 text-sky-800",
  need_info: "bg-amber-100 text-amber-800",
  under_review: "bg-sky-100 text-sky-800",
  approved: "bg-violet-100 text-violet-800",
  published: "bg-teal-100 text-teal-800",
  withdrawn: "bg-rose-100 text-rose-700",
  expired: "bg-amber-100 text-amber-800",
  closed: "bg-secondary-200 text-secondary-600",
};

/**
 * published + 已过报价截止 = 已到期（报价已关闭，可能仍在评审/未定标）。
 * closed + withdrawn = 已撤回；closed + expired = 已到期；其余关闭统一为已关闭。
 */
export function resolveProjectDisplayStatus(
  project: StatusSource,
  nowSec = Math.floor(Date.now() / 1000),
): DisplayProjectStatus {
  if (project.status === "closed") {
    if (project.closeReason === "withdrawn") return "withdrawn";
    if (project.closeReason === "expired") return "expired";
    return "closed";
  }
  if (
    project.status === "published"
    && project.quoteDeadlineAt != null
    && project.quoteDeadlineAt <= nowSec
  ) {
    return "expired";
  }
  return project.status as DisplayProjectStatus;
}

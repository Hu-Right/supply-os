import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  AUTO_REVIEWER,
  REVIEW_RESULT,
  REVIEW_STAGE,
} from "@/partner/shared/constants/procurement";
import { notifyProjectBuyer } from "./procurement-notifications";

export interface AutoReviewChecks {
  completeness: "pass" | "fail";
  identity_clue: "pass" | "risk";
  duplication: "pass" | "suspect";
  technical_sanity: "pass" | "suspect";
  timing_sanity: "pass" | "fail";
  commercial_sanity: "pass" | "suspect";
  compliance: "pass" | "flagged";
  info_security: "pass" | "flagged";
  competition: "pass" | "suspect";
}

function parseCompliance(v: unknown): Record<string, unknown> {
  if (v == null || v === "") return {};
  if (typeof v === "object") return v as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(v)) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * 代理子站提交后自动初审，与主站 runAutoReview 同一组可机判规则。
 * 只落审核证据与需求核验快照，不代替人工两级审核。
 */
export async function runWizardAutoReview(
  db: Pool,
  projectId: number,
  versionNo: number,
  at = Math.floor(Date.now() / 1000),
): Promise<{ reviewId: number; result: "pass" | "need_info" | "risk" | "reject" }> {
  const [rows] = await db.query("SELECT * FROM procurement_projects_effective WHERE id = ? LIMIT 1", [projectId]);
  const project = (rows as RowDataPacket[])[0];
  const checks: AutoReviewChecks = {
    completeness: "pass",
    identity_clue: "risk",
    duplication: "pass",
    technical_sanity: "pass",
    timing_sanity: "pass",
    commercial_sanity: "pass",
    compliance: "pass",
    info_security: "pass",
    competition: "pass",
  };
  const notes: string[] = [];

  if (!project.delivery_country && !project.delivery_city) {
    checks.completeness = "fail";
    notes.push("缺少交付国家/城市");
  }
  if (!project.quote_deadline_at) {
    checks.completeness = "fail";
    notes.push("缺少报价截止时间");
  }
  if (project.quote_deadline_at && Number(project.quote_deadline_at) <= at) {
    checks.timing_sanity = "fail";
    notes.push("报价截止时间早于当前时间");
  }
  const compliance = parseCompliance(project.compliance);
  const hasComplianceFlag = Object.entries(compliance)
    .filter(([key]) => key !== "note")
    .some(([, value]) =>
      Array.isArray(value) ? value.length > 0
        : typeof value === "string" ? value.trim() !== "" : Boolean(value),
    );
  if (hasComplianceFlag) {
    checks.compliance = "flagged";
    notes.push("自述涉及特殊合规项，进入人工合规复核");
  }
  const [dup] = await db.query(
    `SELECT id FROM procurement_projects_effective
      WHERE buyer_id = ? AND id <> ? AND title_zh = ? AND status <> 'draft' LIMIT 1`,
    [project.buyer_id, projectId, project.title_zh],
  );
  if ((dup as RowDataPacket[]).length > 0) {
    checks.duplication = "suspect";
    notes.push("存在同主体同标题历史项目，人工确认是否重复");
  }
  const flagged = checks.completeness === "fail"
    || checks.compliance === "flagged"
    || checks.duplication === "suspect";
  const result: "pass" | "need_info" | "risk" | "reject" = checks.completeness === "fail"
    ? REVIEW_RESULT.NEED_INFO
    : flagged
      ? REVIEW_RESULT.RISK
      : REVIEW_RESULT.PASS;
  const [ins] = await db.execute(
    `INSERT INTO procurement_reviews
       (project_id, version_no, stage, result, reviewer, evidence, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      projectId,
      versionNo,
      REVIEW_STAGE.AUTO,
      result,
      AUTO_REVIEWER,
      JSON.stringify({ checks, generatedAt: at }),
      notes.join("；").slice(0, 500) || null,
      at,
    ],
  );
  await db.execute(
    "UPDATE procurement_projects SET requirement_verify = ?, updated_at = ? WHERE id = ?",
    [result === REVIEW_RESULT.PASS ? "pass" : result, at, projectId],
  );
  if (result !== REVIEW_RESULT.PASS) {
    const failed = (
      [
        ["completeness", checks.completeness],
        ["timing_sanity", checks.timing_sanity],
        ["compliance", checks.compliance],
        ["duplication", checks.duplication],
      ] as const
    )
      .filter(([, value]) => value === "fail" || value === "flagged" || value === "suspect")
      .map(([key]) => key);
    await notifyProjectBuyer(db, projectId, {
      type: "procurement.auto_review",
      link: `/rfq/${projectId}/publish`,
      refId: projectId,
      payload: {
        reference: String(project.reference ?? ""),
        projectId,
        result,
        failed,
        count: failed.length,
      },
      dedupeKey: `procurement.auto_review:${projectId}:v${versionNo}`,
    });
  }
  return { reviewId: Number((ins as { insertId?: number }).insertId ?? 0), result };
}

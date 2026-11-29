/**
 * 投标可行性报告 —— 编排服务（v0.2，拆解剥离后）
 *
 * @module lib/services/feasibility-report/service
 * @description 串起：企业主体解析 → 要求项（**只读**，由后台结构化拆解写入）→ 能力快照
 *              → 判定引擎 → 报告缓存（输入 hash）/落库。LLM 与存储都通过依赖注入，便于单测。
 *
 *              2026-11-30 拆解剥离：公告侧的「要求项抽取」已归后台 intelligence-daily 的
 *              结构化拆解（抽取 → 暂存 → 人工确认 → 写 notice_requirement_items），门户不再
 *              自己抽、也不再写 notice_requirement_items（避免双写入者与两套 prompt 版本）。
 *              门户只在要求项缺失时返回「待拆解」，等后台确认写库后再生成报告。
 *
 *              权限：bid_feasibility_report（企业/人工档）。
 */
import { createHash } from "node:crypto";
import type { AppContext } from "@/lib/db/context";
import { routeError } from "@/lib/middleware/route-handler";
import { EC_ACCESS_FORBIDDEN, EC_INVALID_PARAMS, EC_NOTICE_NOT_FOUND, EC_VIP_ONLY } from "@/shared/constants/api";
import { BID_FEASIBILITY_REPORT_BENEFIT } from "../benefit-matrix";
import { FeasibilityReportRepo, type FeasibilityReportRow } from "@/lib/repos/feasibility-report.repo";
import {
  deriveCapabilities,
  requirementItemFromRow,
  type CapabilityRowLike,
  type DiagnosisRowLike,
  type OpportunityRowLike,
  type PublicNoticeRowLike,
  type SupplierRowLike,
} from "./inputs";
import { evaluateFeasibilityReport } from "./engine";
import type { CapabilityItem, FeasibilityReport, RequirementItem } from "./types";

/** 报告规则版本（要求项版本由后台拆解决定，门户不再声明抽取 prompt） */
export const REPORT_PROMPT_VERSION = "feas-rules-v0.1";

/** 仓储接口（测试用内存实现；生产用 FeasibilityReportRepo） */
export interface FeasibilityReportRepoLike {
  findVerifiedSupplierForUser(userId: number): Promise<SupplierRowLike | null>;
  findSupplierById(supplierId: number): Promise<SupplierRowLike | null>;
  findDiagnosis(userId: number, supplierId: number): Promise<DiagnosisRowLike | null>;
  getNotice(noticePk: number): Promise<PublicNoticeRowLike | null>;
  getOpportunityByNoticeId(noticeId: string | number): Promise<OpportunityRowLike | null>;
  listCapabilityRows(enterpriseId: number): Promise<CapabilityRowLike[]>;
  getLatestRequirements(noticePk: number): Promise<{ version: number; rows: unknown[] }>;
  getLatestReport(noticePk: number, enterpriseId: number): Promise<FeasibilityReportRow | null>;
  listReports(noticePk: number, enterpriseId: number, limit?: number): Promise<Array<{
    id: number;
    generated_at: string | null;
    decision: string | null;
    score: number | string | null;
    prompt_version: string;
  }>>;
  findReportByHash(noticePk: number, enterpriseId: number, inputHash: string): Promise<FeasibilityReportRow | null>;
  saveReport(params: {
    noticePk: number;
    enterpriseId: number;
    inputHash: string;
    report: unknown;
    promptVersion: string;
    model: string | null;
  }): Promise<void>;
}

export interface ReportHistoryItem {
  id: number;
  generatedAt: string | null;
  decision: string | null;
  score: number | null;
  promptVersion: string;
}

export interface FeasibilityDeps {
  repo: FeasibilityReportRepoLike;
  isEntitled: (userId: number, benefitCode: string) => Promise<boolean>;
}

/** 生产依赖装配（路由层调用） */
export function createFeasibilityDeps(ctx: AppContext): FeasibilityDeps {
  return {
    repo: new FeasibilityReportRepo(ctx.dbPool),
    isEntitled: (userId, benefitCode) => ctx.benefitSystemRepo.isEntitled(userId, benefitCode),
  };
}

function inputHashOf(params: {
  noticePk: number;
  enterpriseId: number;
  requirementVersion: number | string;
  requirements: RequirementItem[];
  capabilities: CapabilityItem[];
}): string {
  const stable = JSON.stringify({
    noticePk: params.noticePk,
    enterpriseId: params.enterpriseId,
    requirementVersion: params.requirementVersion,
    requirements: params.requirements.map((r) => ({
      id: r.id,
      type: r.type,
      importance: r.importance,
      title: r.title,
      value: r.value,
      rawText: r.rawText,
    })),
    capabilities: params.capabilities.map((c) => ({
      id: c.id,
      type: c.type,
      name: c.name,
      value: c.value,
      evidenceRefs: c.evidenceRefs?.map((e) => e.id),
    })),
  });
  return createHash("sha256").update(stable).digest("hex");
}

function parseReport(row: FeasibilityReportRow | null): FeasibilityReport | null {
  if (!row) return null;
  const raw = row.report_json;
  if (!raw || typeof raw !== "object") return null;
  return raw as FeasibilityReport;
}

/** 读取已有报告（GET；不触发生成）；stale=企业档案/要求项已变化、缓存版本建议重新生成 */
export async function getFeasibilityReportForNotice(
  deps: FeasibilityDeps,
  params: { userId: number; noticePk: number },
): Promise<{ report: FeasibilityReport | null; enterprise: { id: number; name: string } | null; stale: boolean }> {
  if (!(await deps.isEntitled(params.userId, BID_FEASIBILITY_REPORT_BENEFIT))) {
    routeError(403, EC_VIP_ONLY, "投标可行性报告为企业版权益", { feature: BID_FEASIBILITY_REPORT_BENEFIT });
  }
  const supplier = await deps.repo.findVerifiedSupplierForUser(params.userId);
  if (!supplier) return { report: null, enterprise: null, stale: false };
  const enterpriseId = Number(supplier.id);
  const row = await deps.repo.getLatestReport(params.noticePk, enterpriseId);
  const report = parseReport(row);
  if (!report || !row) {
    return { report: null, enterprise: { id: enterpriseId, name: String(supplier.company ?? "") }, stale: false };
  }

  // 判断缓存是否过期：用当前企业档案 + 最新要求项重算 hash
  let stale = false;
  const latest = await deps.repo.getLatestRequirements(params.noticePk);
  if (latest.rows.length > 0) {
    const requirements = latest.rows.map((item) => requirementItemFromRow(item as never));
    const [diagnosis, capabilityRows] = await Promise.all([
      deps.repo.findDiagnosis(params.userId, enterpriseId),
      deps.repo.listCapabilityRows(enterpriseId),
    ]);
    const capabilities = deriveCapabilities({ enterpriseId, supplier, diagnosis, capabilityRows });
    const currentHash = inputHashOf({
      noticePk: params.noticePk,
      enterpriseId,
      requirementVersion: latest.version,
      requirements,
      capabilities,
    });
    stale = currentHash !== row.input_hash;
  }
  return { report, enterprise: { id: enterpriseId, name: String(supplier.company ?? "") }, stale };
}

/** 报告历史版本（对比不同输入快照/模型版本） */
export async function getReportHistory(
  deps: FeasibilityDeps,
  params: { userId: number; noticePk: number; limit?: number },
): Promise<ReportHistoryItem[]> {
  if (!(await deps.isEntitled(params.userId, BID_FEASIBILITY_REPORT_BENEFIT))) {
    routeError(403, EC_VIP_ONLY, "投标可行性报告为企业版权益", { feature: BID_FEASIBILITY_REPORT_BENEFIT });
  }
  const supplier = await deps.repo.findVerifiedSupplierForUser(params.userId);
  if (!supplier) return [];
  const rows = await deps.repo.listReports(params.noticePk, Number(supplier.id), params.limit ?? 20);
  return rows.map((row) => ({
    id: Number(row.id),
    generatedAt: row.generated_at,
    decision: row.decision,
    score: row.score == null ? null : Number(row.score),
    promptVersion: String(row.prompt_version ?? ""),
  }));
}

/** 生成报告（POST）：无缓存则抽取要求项 + 判定 + 落库 */
export async function generateFeasibilityReport(
  deps: FeasibilityDeps,
  params: { userId: number; noticePk: number; regenerate?: boolean },
): Promise<{ report: FeasibilityReport; cached: boolean; enterprise: { id: number; name: string } }> {
  if (!(await deps.isEntitled(params.userId, BID_FEASIBILITY_REPORT_BENEFIT))) {
    routeError(403, EC_VIP_ONLY, "投标可行性报告为企业版权益", { feature: BID_FEASIBILITY_REPORT_BENEFIT });
  }

  const supplier = await deps.repo.findVerifiedSupplierForUser(params.userId);
  if (!supplier) {
    routeError(403, EC_ACCESS_FORBIDDEN, "请先完成企业认证，再生成投标可行性报告");
  }
  const enterpriseId = Number(supplier.id);
  const enterprise = { id: enterpriseId, name: String(supplier.company ?? "") };

  const notice = await deps.repo.getNotice(params.noticePk);
  if (!notice) routeError(404, EC_NOTICE_NOT_FOUND, "公告不存在");

  // 1) 要求项：只读后台结构化拆解写入的版本；门户不再自己抽、不再写库（单一写入者=后台）
  const latest = await deps.repo.getLatestRequirements(params.noticePk);
  if (latest.rows.length === 0) {
    // 语义性「待拆解」：detail.pendingExtraction=true 供前端展示引导文案（不新造错误码）
    routeError(
      400,
      EC_INVALID_PARAMS,
      "该公告的结构化要求尚未就绪（后台拆解中），请稍后再生成；如需加急可在后台「商机拆单」页确认后生成",
      { noticePk: params.noticePk, pendingExtraction: true },
    );
  }
  const version = latest.version;
  const requirements: RequirementItem[] = latest.rows.map((row) => requirementItemFromRow(row as never));

  // 2) 企业能力快照（自动带出 + 手工确认行）
  const [diagnosis, capabilityRows] = await Promise.all([
    deps.repo.findDiagnosis(params.userId, enterpriseId),
    deps.repo.listCapabilityRows(enterpriseId),
  ]);
  const capabilities = deriveCapabilities({
    enterpriseId,
    supplier,
    diagnosis,
    capabilityRows,
  });
  if (capabilities.length === 0) {
    routeError(400, EC_INVALID_PARAMS, "企业档案缺少可判定的能力项（证书/业绩/注册等），请先完善企业资料");
  }

  // 3) 输入快照与缓存
  const inputHash = inputHashOf({
    noticePk: params.noticePk,
    enterpriseId,
    requirementVersion: version,
    requirements,
    capabilities,
  });
  const cachedRow = params.regenerate ? null : await deps.repo.findReportByHash(params.noticePk, enterpriseId, inputHash);
  const cached = parseReport(cachedRow);
  if (cached) return { report: cached, cached: true, enterprise };

  // 4) 判定并落库
  const now = new Date().toISOString();
  const deadlineIso = notice.deadline_ts != null && Number.isFinite(Number(notice.deadline_ts))
    ? new Date(Number(notice.deadline_ts) * 1000).toISOString()
    : new Date(Date.now() + 90 * 86_400_000).toISOString();
  const report = evaluateFeasibilityReport({
    noticePk: params.noticePk,
    enterpriseId,
    requirements,
    capabilities,
    context: { bidDeadline: deadlineIso, today: now, promptVersion: REPORT_PROMPT_VERSION },
  });
  await deps.repo.saveReport({
    noticePk: params.noticePk,
    enterpriseId,
    inputHash,
    report,
    promptVersion: REPORT_PROMPT_VERSION,
    model: null,
  });
  return { report, cached: false, enterprise };
}


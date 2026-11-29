/**
 * 可行性报告编排服务（拆解剥离后）
 *
 * 语义变化（2026-11-30）：要求项改由后台结构化拆解写入，门户**只读**。
 * 本文件钉住：
 * 1. 无要求项 → 400 且带 pendingExtraction（前端提示「待拆解」，不再自己抽）；
 * 2. 有要求项 → 判定/落库/缓存命中，全程不触发任何 LLM 抽取；
 * 3. 缓存失效（企业档案变化）/ regenerate / 历史版本等既有口径不变。
 */
import { describe, it, expect } from "vitest";
import {
  generateFeasibilityReport,
  getFeasibilityReportForNotice,
  getReportHistory,
  type FeasibilityDeps,
  type FeasibilityReportRepoLike,
} from "@/lib/services/feasibility-report/service";
import type { FeasibilityReportRow } from "@/lib/repos/feasibility-report.repo";
import type { CapabilityRowLike, SupplierRowLike } from "@/lib/services/feasibility-report/inputs";
import { EC_ACCESS_FORBIDDEN, EC_INVALID_PARAMS, EC_VIP_ONLY } from "@/shared/constants/api";

interface FakeState {
  supplier: SupplierRowLike | null;
  notice: Record<string, unknown> | null;
  requirementRows: Array<Record<string, unknown>>;
  capabilityRows: CapabilityRowLike[];
  reports: FeasibilityReportRow[];
  savedReports: number;
}

/** 后台拆解确认后的要求项行（notice_requirement_items 一行） */
function requirementRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    notice_pk: 7,
    version: 1,
    seq: 1,
    requirement_type: "certification",
    importance: "mandatory",
    title: "ISO 9001 认证",
    value_json: JSON.stringify({ kind: "certification", code: "ISO9001" }),
    raw_text: "ISO 9001 required",
    source_json: JSON.stringify({ kind: "notice_text", quote: "ISO 9001 required" }),
    extraction_method: "llm",
    confidence: 0.9,
    prompt_version: "opp-structured-v5-rich",
    ...over,
  };
}

function makeRepo(state: FakeState): FeasibilityReportRepoLike {
  return {
    async findVerifiedSupplierForUser() {
      return state.supplier;
    },
    async findSupplierById() {
      return state.supplier;
    },
    async findDiagnosis() {
      return null;
    },
    async getNotice() {
      return state.notice as never;
    },
    async getOpportunityByNoticeId() {
      return null;
    },
    async listCapabilityRows() {
      return state.capabilityRows;
    },
    async getLatestRequirements() {
      return { version: state.requirementRows.length > 0 ? 1 : 0, rows: state.requirementRows };
    },
    async getLatestReport() {
      return state.reports[state.reports.length - 1] ?? null;
    },
    async findReportByHash(_noticePk, _enterpriseId, hash) {
      return state.reports.find((r) => r.input_hash === hash) ?? null;
    },
    async listReports() {
      return state.reports.map((report, index) => ({
        id: state.reports.length - index,
        generated_at: (report.report_json as { meta?: { generatedAt?: string } }).meta?.generatedAt ?? null,
        decision: (report.report_json as { verdict?: { decision?: string } }).verdict?.decision ?? null,
        score: (report.report_json as { verdict?: { score?: number } }).verdict?.score ?? null,
        prompt_version: report.prompt_version,
      }));
    },
    async saveReport({ inputHash, report }) {
      state.savedReports += 1;
      state.reports.push({
        report_json: report,
        input_hash: inputHash,
        prompt_version: "feas-rules-v0.1",
        model: null,
        created_at: new Date().toISOString(),
      });
    },
  };
}

function makeDeps(repo: FeasibilityReportRepoLike, overrides: Partial<FeasibilityDeps> = {}): FeasibilityDeps {
  return {
    repo,
    isEntitled: async () => true,
    ...overrides,
  };
}

function baseState(): FakeState {
  return {
    supplier: { id: 1001, company: "宁波照明" },
    notice: {
      notice_pk: 7,
      notice_id: "N7",
      title: "Tender",
      description: "ISO 9001 required",
      country_code: "FR",
      deadline_ts: 1790000000,
      attachments: [],
    },
    requirementRows: [requirementRow()],
    // 证书单一事实源=能力档案（2026-11-19）
    capabilityRows: [{
      id: 1,
      enterprise_id: 1001,
      capability_type: "certification",
      name: "ISO 9001",
      value_json: { kind: "certification", code: "ISO9001", validUntil: null },
      evidence_refs_json: null,
      confirmation_json: null,
    }],
    reports: [],
    savedReports: 0,
  };
}

describe("feasibility-report 编排服务（要求项只读）", () => {
  it("无权益 → 403 EC_VIP_ONLY", async () => {
    const state = baseState();
    const deps = makeDeps(makeRepo(state), { isEntitled: async () => false });
    await expect(generateFeasibilityReport(deps, { userId: 1, noticePk: 7 })).rejects.toMatchObject({
      status: 403,
      code: EC_VIP_ONLY,
    });
  });

  it("未认证企业 → 403 EC_ACCESS_FORBIDDEN", async () => {
    const state = baseState();
    state.supplier = null;
    await expect(generateFeasibilityReport(makeDeps(makeRepo(state)), { userId: 1, noticePk: 7 })).rejects.toMatchObject({
      status: 403,
      code: EC_ACCESS_FORBIDDEN,
    });
  });

  it("公告不存在 → 404", async () => {
    const state = baseState();
    state.notice = null;
    await expect(generateFeasibilityReport(makeDeps(makeRepo(state)), { userId: 1, noticePk: 7 })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("要求项缺失（后台未拆解）→ 400 且带 pendingExtraction，不再自己抽", async () => {
    const state = baseState();
    state.requirementRows = [];
    await expect(generateFeasibilityReport(makeDeps(makeRepo(state)), { userId: 1, noticePk: 7 })).rejects.toMatchObject({
      status: 400,
      code: EC_INVALID_PARAMS,
      message: expect.stringContaining("尚未就绪"),
    });
    expect(state.savedReports).toBe(0);
  });

  it("有要求项：判定 → 落库；第二次命中缓存", async () => {
    const state = baseState();
    const deps = makeDeps(makeRepo(state));

    const first = await generateFeasibilityReport(deps, { userId: 1, noticePk: 7 });
    expect(first.cached).toBe(false);
    expect(first.enterprise).toEqual({ id: 1001, name: "宁波照明" });
    expect(state.savedReports).toBe(1);
    expect(first.report.meta.noticePk).toBe(7);
    // 能力项没有证书有效期 → 规则保守判 unknown，报告为 conditional
    expect(first.report.verdict.decision).toBe("conditional");

    const second = await generateFeasibilityReport(deps, { userId: 1, noticePk: 7 });
    expect(second.cached).toBe(true);
    expect(state.savedReports).toBe(1);
  });

  it("企业档案没有可判定能力项 → 400 并提示先完善资料", async () => {
    const state = baseState();
    state.capabilityRows = [];
    await expect(generateFeasibilityReport(makeDeps(makeRepo(state)), { userId: 1, noticePk: 7 })).rejects.toMatchObject({
      status: 400,
      code: EC_INVALID_PARAMS,
      message: expect.stringContaining("企业档案缺少可判定的能力项"),
    });
  });

  it("GET 无报告：返回 report=null 但不报错（带上企业名）", async () => {
    const state = baseState();
    const data = await getFeasibilityReportForNotice(makeDeps(makeRepo(state)), { userId: 1, noticePk: 7 });
    expect(data.report).toBeNull();
    expect(data.enterprise).toEqual({ id: 1001, name: "宁波照明" });
  });

  it("GET 有报告：返回缓存的报告 JSON", async () => {
    const state = baseState();
    const deps = makeDeps(makeRepo(state));
    await generateFeasibilityReport(deps, { userId: 1, noticePk: 7 });
    const data = await getFeasibilityReportForNotice(deps, { userId: 1, noticePk: 7 });
    expect(data.report?.meta.noticePk).toBe(7);
    expect(data.enterprise?.id).toBe(1001);
  });

  it("企业档案变化后 GET 标记 stale（建议重新生成）", async () => {
    const state = baseState();
    const deps = makeDeps(makeRepo(state));
    await generateFeasibilityReport(deps, { userId: 1, noticePk: 7 });
    const fresh = await getFeasibilityReportForNotice(deps, { userId: 1, noticePk: 7 });
    expect(fresh.stale).toBe(false);

    state.capabilityRows.push({
      id: 2,
      enterprise_id: 1001,
      capability_type: "experience",
      name: "新增业绩",
      value_json: { kind: "experience", count: 2, years: 3 },
      evidence_refs_json: [],
      confirmation_json: {},
    });
    const staleData = await getFeasibilityReportForNotice(deps, { userId: 1, noticePk: 7 });
    expect(staleData.stale).toBe(true);
  });

  it("regenerate：忽略报告缓存，用同一版要求项重新判定", async () => {
    const state = baseState();
    const deps = makeDeps(makeRepo(state));
    await generateFeasibilityReport(deps, { userId: 1, noticePk: 7 });
    expect(state.savedReports).toBe(1);

    const regenerated = await generateFeasibilityReport(deps, { userId: 1, noticePk: 7, regenerate: true });
    expect(regenerated.cached).toBe(false);
    expect(state.savedReports).toBe(2);
  });

  it("历史版本：返回该公告+企业的报告版本（含结论/评分）", async () => {
    const state = baseState();
    const deps = makeDeps(makeRepo(state));
    await generateFeasibilityReport(deps, { userId: 1, noticePk: 7 });
    await generateFeasibilityReport(deps, { userId: 1, noticePk: 7, regenerate: true });

    const versions = await getReportHistory(deps, { userId: 1, noticePk: 7 });
    expect(versions.length).toBeGreaterThanOrEqual(1);
    expect(versions[0].decision).toBe("conditional");
    expect(versions[0].promptVersion).toBe("feas-rules-v0.1");
  });
});

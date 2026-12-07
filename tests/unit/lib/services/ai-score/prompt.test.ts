/**
 * AI 适配评分 Prompt 模板测试
 * @module tests/unit/lib/services/ai-score/prompt.test.ts
 * @description 动态权重分支 + 用户提示词组装（V3 诊断表单）+ self/candidate 视角，
 *              并钉住「V3 24 个表单列全部进入维度判据、不重不漏」的结构约束。
 */
import { describe, it, expect } from "vitest";
import {
  getDimensionWeights, buildScoreUserPrompt, DIMENSION_V2_SOURCES, SCORE_DIMENSIONS,
} from "@/lib/services/ai-score/prompt";
import { DIAGNOSIS_V3_COLUMNS } from "@/shared/constants/diagnosis-v3";
import { DIAGNOSIS_AI_LABEL_ZH } from "@/lib/services/ai/shared/supplier-profile";

describe("getDimensionWeights 按公告类型动态调整", () => {
  it("工程类：资质 30% 最高", () => {
    const w = getDimensionWeights("工程施工类");
    expect(w.qualification).toBe(0.30);
    expect(w.region).toBe(0.20);
  });

  it("英文 construction 亦命中工程类权重", () => {
    expect(getDimensionWeights("Construction Works").qualification).toBe(0.30);
  });

  it("货物类：价格 25% 最高", () => {
    const w = getDimensionWeights("货物采购");
    expect(w.price).toBe(0.25);
    expect(getDimensionWeights("Goods Supply").price).toBe(0.25);
  });

  it("服务类：地域/资质 25% 最高", () => {
    const w = getDimensionWeights("咨询服务");
    expect(w.qualification).toBe(0.25);
    expect(w.region).toBe(0.25);
  });

  it("未知类型 → 通用权重", () => {
    const w = getDimensionWeights("其他类型");
    expect(w.qualification).toBe(0.20);
    expect(getDimensionWeights(undefined).qualification).toBe(0.20);
  });
});

describe("buildScoreUserPrompt 画像组装（V3 诊断）", () => {
  const notice = {
    title: "LED 采购", notice_type: "货物采购", country: "DE",
    estimated_value: "100万", deadline: "2026-10-01",
    eligibility: "ISO9001", technical_hurdles: "", supplier_conditions: "",
  };

  /** 基本信息 + V3 诊断作答（列名与 supplier_diagnosis 完全一致） */
  const supplier = {
    company: "工厂A", industry: "", products: "LED", certification: "ISO9001",
    country: "CN", city: "深圳", type: "工厂", registered_capital: "500万",
    established_at: "2010-01-01",
    target_markets: "DE",
    target_channels: "UNGM 联合国采购门户",
    compliance_governance: "两者都有并年度培训",
    export_entity: "上述齐备且实际出口过",
    finance_credit: "审计 + 授信 + 可开履约保函",
    technical_response: "有模板库，且 3 个以上项目按此交付",
    technical_differentiation: "有同类案例（合同/验收）可举证",
    standard_adaptation: "有差异清单与整改方案",
    delivery_model: "自营团队 + 本地服务点",
    project_control: "有 PMO 或系统化管控 + 风险登记册",
    supply_assurance: "关键物料双源或备选供应商",
    quality_system: "ISO 9001 已认证",
    hse_record: "双体系认证 + 近 3 年无重大事故",
    service_sla: "本地备件库 + 48 小时响应",
    warranty_terms: "接受 24 个月质保",
    cost_pricing: "含汇率物流与账期资金成本",
    trade_terms: "DAP / CIF 均可",
    english_evidence_level: "有英文检测报告或业绩证明",
    english_meeting_capability: "可独立参与视频澄清会",
    international_visibility: "UNGM / SAM.gov 已注册",
    local_presence: "主要市场有代理 + 服务点",
    overseas_record: "有海外项目",
    record_evidence: "合同 + 验收",
    team_discipline: "3 人以上专职 + 台账",
  };

  const blankDiagnosis = Object.fromEntries(DIAGNOSIS_V3_COLUMNS.map((c) => [c, ""]));

  it("无画像 → 通用基准分分支", () => {
    const p = buildScoreUserPrompt(notice, null);
    expect(p).toContain("未绑定企业画像");
  });

  it("画像 company 为空 → 走通用基准分分支", () => {
    const p = buildScoreUserPrompt(notice, { ...supplier, company: "  " });
    expect(p).toContain("未绑定企业画像");
  });

  it("完整画像 → 含企业画像与动态权重说明", () => {
    const p = buildScoreUserPrompt(notice, supplier);
    expect(p).toContain("我的企业画像");
    expect(p).toContain("工厂A");
    expect(p).toContain("综合分 = 加权平均");
    expect(p).toContain("25%"); // 货物类价格权重
  });

  it("诊断列全空 → 明确标注未填写，不拿空串当事实", () => {
    const p = buildScoreUserPrompt(notice, { ...supplier, ...blankDiagnosis });
    expect(p).toContain("未填写诊断表");
    expect(p).toContain("保守分");
  });

  it("部分作答 → 已答题输出取值、未答题标为「未答」", () => {
    const label = DIAGNOSIS_AI_LABEL_ZH.finance_credit;
    const p = buildScoreUserPrompt(notice, { ...supplier, ...blankDiagnosis, finance_credit: "审计 + 授信" });
    expect(p).toContain(`${label}=审计 + 授信`);
    expect(p).toContain(`${DIAGNOSIS_AI_LABEL_ZH.target_markets}=未答`);
    expect(p).not.toContain("员工规模");
  });

  it("逐维度打印判据，维度名与字段可对应", () => {
    const p = buildScoreUserPrompt(notice, supplier);
    expect(p).toContain("资质与合规（qualification）依据：");
    expect(p).toContain(DIAGNOSIS_AI_LABEL_ZH.target_markets);
    expect(p).toContain("资质与文件管理（certification）依据：");
  });
});

describe("V3 诊断列与 7 维度判据的结构闭合", () => {
  it("24 个表单列不重不漏地各被一个维度引用一次", () => {
    const used = SCORE_DIMENSIONS.flatMap((dim) => [...DIMENSION_V2_SOURCES[dim]]);
    const expected = DIAGNOSIS_V3_COLUMNS;

    expect(new Set(used).size).toBe(used.length); // 同一列不得驱动两个维度
    expect([...expected].sort()).toEqual([...used].sort()); // 加题后漏挂 prompt 会在此报错
    expect(expected).toHaveLength(24);
  });

  it("判据列名必须是真实 V3 诊断列（防手打错列名后静默失联）", () => {
    for (const dim of SCORE_DIMENSIONS) {
      for (const column of DIMENSION_V2_SOURCES[dim]) {
        expect(DIAGNOSIS_V3_COLUMNS).toContain(column);
      }
    }
  });
});

describe("buildScoreUserPrompt perspective 视角切换", () => {
  const notice = { title: "T", notice_type: "RFQ", country: "CN", estimated_value: 1, deadline: "d", eligibility: "", technical_hurdles: "", supplier_conditions: "" };
  const supplier = { company: "某公司", industry: "电子", products: "P" };

  it("默认 self 视角使用「我的企业画像」与第一人称指令", () => {
    const p = buildScoreUserPrompt(notice, supplier);
    expect(p).toContain("我的企业画像");
    expect(p).toContain("评估我参与本标的适配度");
    expect(p).not.toContain("候选供应商画像");
  });

  it("candidate 视角使用「候选供应商画像」与第三人称指令", () => {
    const p = buildScoreUserPrompt(notice, supplier, "candidate");
    expect(p).toContain("候选供应商画像");
    expect(p).toContain("评估该供应商承接本标的适配度");
    expect(p).not.toContain("我的企业画像");
  });
});

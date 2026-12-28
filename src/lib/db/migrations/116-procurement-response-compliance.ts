/**
 * 迁移 116 · RFQ 报价符合性审查字段
 *
 * 采购方仅对通过符合性审查的报价比较最低含税总价。合规结果、审核清单、
 * 审核人和时间落在原响应行上，供比价、定标校验和审计共同读取。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 116,
  name: "procurement_response_compliance",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(dbPool, "procurement_responses", "compliance_status",
      "compliance_status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/pass/fail'");
    await ensureColumn(dbPool, "procurement_responses", "compliance_note",
      "compliance_note VARCHAR(500) DEFAULT NULL COMMENT '符合性审查意见/淘汰原因'");
    await ensureColumn(dbPool, "procurement_responses", "compliance_checklist",
      "compliance_checklist JSON DEFAULT NULL COMMENT '逐项符合性审查清单'");
    await ensureColumn(dbPool, "procurement_responses", "compliance_reviewed_by",
      "compliance_reviewed_by BIGINT UNSIGNED DEFAULT NULL COMMENT '审查人 users.id'");
    await ensureColumn(dbPool, "procurement_responses", "compliance_reviewed_at",
      "compliance_reviewed_at INT UNSIGNED DEFAULT NULL COMMENT '审查时间（秒）'");
  },
};

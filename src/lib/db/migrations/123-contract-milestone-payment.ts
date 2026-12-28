/**
 * 迁移 123 · 履约节点付款登记
 *
 * 仅记录采购方对某履约节点的付款金额与是否已在平台登记付款，不接入真实支付。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 123,
  name: "contract_milestone_payment",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_contract_milestones",
      "payment_amount",
      "payment_amount DECIMAL(20,2) DEFAULT NULL COMMENT '该节点登记的付款金额；NULL 表示不登记付款'",
    );
    await ensureColumn(
      dbPool,
      "procurement_contract_milestones",
      "payment_status",
      "payment_status VARCHAR(16) NOT NULL DEFAULT 'none' COMMENT 'none/pending/paid'",
    );
    await ensureColumn(
      dbPool,
      "procurement_contract_milestones",
      "paid_by",
      "paid_by BIGINT UNSIGNED DEFAULT NULL COMMENT '登记付款的采购方账号 users.id'",
    );
    await ensureColumn(
      dbPool,
      "procurement_contract_milestones",
      "paid_at",
      "paid_at INT UNSIGNED DEFAULT NULL COMMENT '登记付款时间（秒）'",
    );
  },
};

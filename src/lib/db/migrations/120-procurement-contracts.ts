/**
 * 迁移 120 · 中标合同与履约确认
 *
 * 每条 award 最多一份合同：draft（草稿）→ issued（采购方发出）→ accepted（供应商接受，履约中）
 * → completed（采购方确认履约完成）；草稿或待接受阶段可取消。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 120,
  name: "procurement_contracts",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS procurement_contracts (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        contract_no VARCHAR(40) NOT NULL COMMENT 'OSCT-{年}-{6位id}',
        project_id INT UNSIGNED NOT NULL COMMENT 'procurement_projects.id',
        version_no INT UNSIGNED NOT NULL COMMENT '定标所针对的需求版本',
        award_id BIGINT UNSIGNED NOT NULL COMMENT 'procurement_awards.id',
        supplier_id INT UNSIGNED NOT NULL COMMENT 'supplier.id',
        buyer_id INT UNSIGNED NOT NULL COMMENT 'procurement_buyers.id',
        title VARCHAR(300) NOT NULL,
        scope TEXT DEFAULT NULL COMMENT '合同范围摘要',
        amount DECIMAL(20,2) DEFAULT NULL,
        currency VARCHAR(10) DEFAULT NULL,
        delivery_due_date DATE DEFAULT NULL COMMENT '履约完成期限',
        payment_terms VARCHAR(500) DEFAULT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/issued/accepted/completed/cancelled',
        created_by BIGINT UNSIGNED NOT NULL,
        created_at INT UNSIGNED NOT NULL,
        updated_at INT UNSIGNED NOT NULL,
        issued_by BIGINT UNSIGNED DEFAULT NULL,
        issued_at INT UNSIGNED DEFAULT NULL,
        accepted_by BIGINT UNSIGNED DEFAULT NULL,
        accepted_at INT UNSIGNED DEFAULT NULL,
        completed_by BIGINT UNSIGNED DEFAULT NULL,
        completed_at INT UNSIGNED DEFAULT NULL,
        cancelled_by BIGINT UNSIGNED DEFAULT NULL,
        cancelled_at INT UNSIGNED DEFAULT NULL,
        cancel_reason VARCHAR(255) DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uq_pcontract_no (contract_no),
        UNIQUE KEY uq_pcontract_award (award_id),
        KEY idx_pcontract_project (project_id, status),
        KEY idx_pcontract_supplier (supplier_id, status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        COMMENT='中标合同确认与基础履约状态'`,
    );
  },
};

/**
 * 迁移 114 · 单篇公告资料包订单（¥500，人工客服对接）
 *
 * @module lib/db/migrations/114-notice-pack-orders
 * @description 用户支付 ¥500 购买单条公告的 4 份人工定制资料：
 *              采购详情、投标网站指南、竞争对手调研、买家分析。
 *              支付仍在统一 orders 表（product_kind=notice_pack）；
 *              本表承载履约：客服分配、联系方式、4 个文档的上传交付。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 114,
  name: "notice_pack_orders",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS notice_pack_orders (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        order_no VARCHAR(80) NOT NULL COMMENT '统一 orders.order_no（NP 前缀）',
        user_id BIGINT UNSIGNED NOT NULL,
        notice_id BIGINT UNSIGNED NOT NULL,
        notice_title VARCHAR(500) NOT NULL DEFAULT '',
        buyer_name VARCHAR(255) NULL,
        country_code VARCHAR(2) NULL,
        deadline_at BIGINT NULL COMMENT '公告截止时间（epoch 秒）快照',
        source_url VARCHAR(1000) NULL,
        contact_phone VARCHAR(64) NULL COMMENT '手机号',
        contact_wechat VARCHAR(100) NULL COMMENT '微信号',
        contact_email VARCHAR(190) NULL,
        amount DECIMAL(10,2) NOT NULL DEFAULT 500.00,
        currency VARCHAR(10) NOT NULL DEFAULT 'CNY',
        status VARCHAR(24) NOT NULL DEFAULT 'pending_payment'
          COMMENT 'pending_payment / awaiting_assignment / assigned / in_progress / delivered / refunded / cancelled',
        assigned_to VARCHAR(190) NULL COMMENT '接手客服（姓名或账号，可读）',
        assigned_by VARCHAR(190) NULL COMMENT '分配人（运营账号）',
        assigned_at DATETIME NULL,
        paid_at DATETIME NULL,
        delivered_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NULL ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_notice_pack_order_no (order_no),
        KEY idx_notice_pack_user_notice (user_id, notice_id),
        KEY idx_notice_pack_status_created (status, created_at),
        KEY idx_notice_pack_notice (notice_id),
        KEY idx_notice_pack_assigned (assigned_to)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='单篇公告资料包（人工交付）'`,
    );

    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS notice_pack_deliverables (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        order_no VARCHAR(80) NOT NULL,
        doc_type VARCHAR(32) NOT NULL COMMENT 'procurement_detail / website_guide / competitor_research / buyer_analysis',
        sort_no TINYINT UNSIGNED NOT NULL DEFAULT 0,
        status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending / delivered',
        file_name VARCHAR(120) NULL COMMENT 'upload_files.filename',
        original_name VARCHAR(255) NULL COMMENT '客服上传时的原始文件名',
        mime_type VARCHAR(100) NULL,
        size_bytes INT UNSIGNED NULL,
        delivered_by VARCHAR(190) NULL COMMENT '上传的运营账号',
        delivered_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NULL ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_notice_pack_deliverable (order_no, doc_type),
        KEY idx_notice_pack_deliverable_order (order_no)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='单篇公告资料包 · 四个交付文档'`,
    );
  },
};

/**
 * 迁移 130 · 建立 notice_rfq 采购公告扩展表
 *
 * title/正文/付款条件/截止时间等公开字段在 notice；为不丢失 HF 采购配置，
 * 其余采购表单字段先复制到 notice_rfq，作为 notice 聚合内的 1:1 扩展。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

const COLUMNS = [
  "purpose", "object_types", "method", "budget_amount", "budget_currency", "budget_public",
  "delivery_country", "delivery_city", "delivery_address", "deadline_date",
  "install_needs", "logistics_note", "guarantees", "supplier_quals",
  "supplier_confirm_date", "contract_date", "compliance", "authorize_publish",
  "contact_disclosure", "primary_ugt_code", "usage_env", "incoterm_version",
  "batch_delivery", "batch_note", "funding_source", "contracting_mode", "qty_tolerance",
  "cert_requirements", "delivery_country_code", "incoterm_place", "guarantee_config",
  "supplier_type", "allow_partial_bid", "max_award_lots", "max_price_amount", "other_notes",
] as const;

export const migration: Migration = {
  version: 130,
  name: "notice_rfq_extension",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS notice_rfq (
         notice_id bigint unsigned NOT NULL,
         purpose varchar(20) NOT NULL DEFAULT 'real',
         object_types varchar(120) NOT NULL DEFAULT 'goods',
         method varchar(16) NOT NULL DEFAULT 'rfq',
         budget_amount decimal(20,2) NULL,
         budget_currency varchar(10) NOT NULL DEFAULT 'CNY',
         budget_public tinyint(1) NOT NULL DEFAULT 0,
         delivery_country varchar(80) NULL,
         delivery_city varchar(120) NULL,
         delivery_address varchar(500) NULL,
         deadline_date date NULL,
         install_needs varchar(200) NULL,
         logistics_note text NULL,
         guarantees varchar(120) NULL,
         supplier_quals text NULL,
         supplier_confirm_date date NULL,
         contract_date date NULL,
         compliance json NULL,
         authorize_publish tinyint(1) NOT NULL DEFAULT 0,
         contact_disclosure varchar(20) NOT NULL DEFAULT 'none',
         primary_ugt_code varchar(32) NULL,
         usage_env text NULL,
         incoterm_version varchar(20) NULL,
         batch_delivery tinyint(1) NOT NULL DEFAULT 0,
         batch_note varchar(500) NULL,
         funding_source varchar(40) NULL,
         contracting_mode varchar(24) NULL,
         qty_tolerance varchar(20) NULL,
         cert_requirements json NULL,
         delivery_country_code char(2) NULL,
         incoterm_place varchar(120) NULL,
         guarantee_config json NULL,
         supplier_type varchar(24) NOT NULL DEFAULT 'any',
         allow_partial_bid tinyint(1) NOT NULL DEFAULT 1,
         max_award_lots int unsigned NULL,
         max_price_amount decimal(20,2) NULL,
         other_notes text NULL,
         created_at int unsigned NOT NULL DEFAULT 0,
         updated_at int unsigned NOT NULL DEFAULT 0,
         PRIMARY KEY (notice_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    );
    const insertCols = COLUMNS.join(", ");
    const selectCols = COLUMNS.map((c) => `p.${c}`).join(", ");
    await dbPool.query(
      `INSERT IGNORE INTO notice_rfq (notice_id, ${insertCols}, created_at, updated_at)
       SELECT p.notice_pk, ${selectCols}, UNIX_TIMESTAMP(), UNIX_TIMESTAMP()
         FROM procurement_projects p
        WHERE p.notice_pk IS NOT NULL`,
    );
  },
};

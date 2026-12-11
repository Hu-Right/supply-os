/**
 * 迁移 107 · 产业带（国家级产业集群口径）
 *
 * @module lib/db/migrations/107-industry-belt
 * @description 供应商「产业带」维度：名录字典（industry_belt，program 区分国家先进
 *              制造业集群 / 中小企业特色产业集群两套名录，可扩展）+ 供应商归属关系
 *              （supplier_belt_rel，仿 supplier_industry_rel 的关系表形态）。
 *              名录与归属数据由种子脚本（scripts/tools/seed-industry-belt.mjs）导入，
 *              平台侧只读消费（名录页 / 带详情页 / 供应商列表筛选），不提供管理端写入。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 107,
  name: "industry_belt",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS industry_belt (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         name VARCHAR(200) NOT NULL COMMENT '集群名称（如 苏州市纳米新材料集群）',
         program TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '名录：1=国家先进制造业集群 2=中小企业特色产业集群',
         batch VARCHAR(50) NULL COMMENT '认定批次（如 2022第一批）',
         province VARCHAR(50) NULL COMMENT '集群所在省份',
         city VARCHAR(50) NULL COMMENT '集群所在城市',
         industry_summary VARCHAR(500) NULL COMMENT '主导产业描述（官方名单口径）',
         industry_codes JSON NULL COMMENT '关联 UGT-I 行业码数组（供与行业筛选联动）',
         status TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '1=启用 0=停用',
         sort INT NOT NULL DEFAULT 0 COMMENT '排序权重（小在前）',
         created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (id),
         UNIQUE KEY uk_belt_program_name (program, name),
         KEY idx_belt_status_sort (status, sort),
         KEY idx_belt_province (province)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
       COMMENT='产业带名录（国家级产业集群口径）'`,
    );
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS supplier_belt_rel (
         id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         supplier_id BIGINT UNSIGNED NOT NULL COMMENT '供应商 id（supplier.id）',
         belt_id BIGINT UNSIGNED NOT NULL COMMENT '产业带 id（industry_belt.id）',
         source VARCHAR(20) NOT NULL DEFAULT 'manual' COMMENT 'manual|import',
         created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (id),
         UNIQUE KEY uk_supplier_belt (supplier_id, belt_id),
         KEY idx_belt_supplier (belt_id, supplier_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
       COMMENT='供应商×产业带归属关系'`,
    );
  },
};

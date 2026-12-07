/**
 * 迁移 100 · 供应商执照增加 sha256 指纹
 *
 * @module lib/db/migrations/100-supplier-license-hash
 * @description 「同一账号、同一公司主体」的供应商与采购方两个身份可以复用同一张营业执照
 *              （只共享执照文件，不共享资料与审核结论）。复用与「执照是否已被换掉」的判断
 *              都以文件内容 sha256 为准；采购方侧已有 license_file_hash，供应商侧补同口径列。
 *
 *              幂等：列已存在则跳过。存量执照在首次读取时懒计算并回填，不做批量迁移。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 100,
  name: "supplier_license_file_hash",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "supplier",
      "license_file_hash",
      "license_file_hash char(64) DEFAULT NULL COMMENT '营业执照文件 sha256；用于两个身份复用执照与换照检测'",
    );
  },
};

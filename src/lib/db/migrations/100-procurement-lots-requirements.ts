/**
 * 迁移 100 · 标包级资质/交付/评标字段
 *
 * @module lib/db/migrations/100-procurement-lots-requirements
 * @description 大额多标包采购里，每个包的资质、交付和评标方式不同；此前这些
 *              只能写在项目级或范围说明里，供应商无法按包响应。本迁移给
 *              `procurement_lots` 增加 5 个可空字段，项目级字段继续作为缺省/兜底。
 *
 *              幂等：列已存在则跳过。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 100,
  name: "procurement_lots_requirements",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "qualification_requirements",
      "qualification_requirements TEXT NULL COMMENT '标包级资质/认证要求（自由文本：强制/加分自行标注）'",
    );
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "delivery_days",
      "delivery_days INT UNSIGNED NULL COMMENT '标包交付天数（自下单/合同生效起）；NULL=跟随项目'",
    );
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "delivery_note",
      "delivery_note VARCHAR(500) NULL COMMENT '标包交付说明（分批/安装/调试/培训等）'",
    );
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "award_method",
      "award_method VARCHAR(32) NULL COMMENT '标包评标方式：lowest_price/lowest_evaluated/comprehensive/eligibility_filter；NULL=跟随项目'",
    );
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "award_note",
      "award_note VARCHAR(500) NULL COMMENT '标包评标说明（权重/门槛/特殊规则）'",
    );
  },
};

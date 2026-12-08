/**
 * 迁移 105 · 标包资质结构化
 *
 * @module lib/db/migrations/105-procurement-lots-cert-json
 * @description 项目级资质已是结构化 `CertRequirement[]`，标包级还只有自由文本。
 *              新增 JSON 列存同一结构；旧文本列保留为可读摘要/兼容兜底，
 *              读取时 JSON 优先、文本兜底。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 105,
  name: "procurement_lots_cert_json",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "qualification_requirements_json",
      "qualification_requirements_json JSON NULL COMMENT '标包级结构化资质要求：[{code,name,custom,mandatory}]；旧文本列保留兼容'",
    );
  },
};

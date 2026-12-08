/**
 * 迁移 102 · 标包级技术/验收/质保字段
 *
 * @module lib/db/migrations/102-procurement-lots-technical
 * @description 17 个包的技术标准、验收方式和质保要求差异很大；此前只能写在
 *              标包范围说明里。给 `procurement_lots` 增加 3 个可空文本字段，
 *              让每个包能单独说明技术/验收/质保，模板与导入同步支持。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 102,
  name: "procurement_lots_technical",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "technical_requirements",
      "technical_requirements TEXT NULL COMMENT '标包级技术标准/规格要求（自由文本）'",
    );
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "acceptance_method",
      "acceptance_method TEXT NULL COMMENT '标包级验收方式（抽检/第三方检测/现场调试等）'",
    );
    await ensureColumn(
      dbPool,
      "procurement_lots",
      "warranty_terms",
      "warranty_terms VARCHAR(500) NULL COMMENT '标包级质保/备件要求'",
    );
  },
};

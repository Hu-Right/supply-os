/**
 * 迁移 101 · 需求附件按标包归属
 *
 * @module lib/db/migrations/101-procurement-attachments-lot
 * @description 多标包采购里，技术文件/BOM/图纸必须能按包区分，否则供应商看到
 *              一堆文件不知道哪个包用。附件在草稿期上传，标包会被 `replaceDraftItems`
 *              整表重建，因此这里存 `lot_no`（业务编号）而不是 `lot_id`，避免外键悬空。
 *
 *              幂等：列已存在则跳过。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 101,
  name: "procurement_attachments_lot",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "procurement_attachments",
      "lot_no",
      "lot_no VARCHAR(20) NULL COMMENT '所属标包号（NULL=项目级/未分包）；按业务编号而非 lot_id，避免标包重建后悬空'",
    );
  },
};

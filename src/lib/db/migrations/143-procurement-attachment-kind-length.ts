/**
 * 迁移 143 · 采购附件类型列扩容
 *
 * 平台生成文件类型 generated_procurement_file / generated_bid_format 超过
 * procurement_attachments.kind 的 VARCHAR(20)，提交写入时会报 Data too long。
 * 扩容到 VARCHAR(40)，保留原有全部附件类型。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 143,
  name: "procurement_attachment_kind_length",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      "ALTER TABLE `procurement_attachments` " +
        "MODIFY COLUMN `kind` VARCHAR(40) NOT NULL DEFAULT 'requirement' " +
        "COMMENT '类型：purchase_list/requirement/tech_doc/drawing/bom/sample/other/generated_procurement_file/generated_bid_format'",
    );
  },
};

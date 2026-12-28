/**
 * 迁移 117 · 代理账户的采购主体委托授权
 *
 * 采购主体本人使用自己的账号发布无需委托；不同账号的代理发布必须持有
 * 被代理采购主体出具的书面授权，并绑定代理账号、采购主体、授权文件和有效期。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 117,
  name: "partner_procurement_authorizations",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE TABLE IF NOT EXISTS partner_procurement_authorizations (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        partner_account_id INT UNSIGNED NOT NULL COMMENT '被授权的代理账户 partner_accounts.id',
        buyer_id INT UNSIGNED NOT NULL COMMENT '被代理采购主体 procurement_buyers.id',
        board_id VARCHAR(64) DEFAULT NULL COMMENT '限定发布板块；NULL 表示该采购主体全部授权板块',
        authorization_file_key VARCHAR(255) NOT NULL COMMENT '授权文件 upload_files.file_key',
        authorization_file_hash CHAR(64) NOT NULL COMMENT '授权文件 SHA-256',
        authorized_by BIGINT UNSIGNED NOT NULL COMMENT '出具授权的采购主体账号 users.id',
        valid_from INT UNSIGNED NOT NULL COMMENT '授权开始时间（秒）',
        valid_until INT UNSIGNED NOT NULL COMMENT '授权截止时间（秒）',
        status VARCHAR(16) NOT NULL DEFAULT 'active' COMMENT 'active/revoked',
        revoked_by BIGINT UNSIGNED DEFAULT NULL,
        revoked_at INT UNSIGNED DEFAULT NULL,
        revoke_reason VARCHAR(255) DEFAULT NULL,
        created_at INT UNSIGNED NOT NULL,
        updated_at INT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY idx_ppa_lookup (partner_account_id, buyer_id, status, valid_until),
        KEY idx_ppa_buyer (buyer_id, status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        COMMENT='采购主体→代理发布方的书面委托授权'`,
    );
    await ensureColumn(
      dbPool,
      "procurement_projects",
      "partner_authorization_id",
      "partner_authorization_id BIGINT UNSIGNED DEFAULT NULL COMMENT '代理发布使用的委托授权记录；自发布为空'",
    );
  },
};

/**
 * 迁移 095 · 退役 platform_aliases，别名并回 platform
 *
 * @module lib/db/migrations/095-platform-aliases-retire
 * @description platform 是来源平台主表；platform_aliases 只是历史匹配辅助表。
 *              本迁移把别名/host 并回 platform.aliases（换行分隔的普通 TEXT），
 *              补齐缺失的 platform 行，然后 drop platform_aliases。
 *              幂等：表不存在时只保证 platform.aliases 列存在。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

async function tableExists(dbPool: Pool, table: string): Promise<boolean> {
  const [rows] = await dbPool.query(
    "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1",
    [table],
  );
  return (rows as unknown[]).length > 0;
}

export const migration: Migration = {
  version: 95,
  name: "platform_aliases_retire",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "platform",
      "aliases",
      "aliases TEXT NULL COMMENT '来源别名/域名（换行分隔，由 platform_aliases 并入）'",
    );

    if (!(await tableExists(dbPool, "platform_aliases"))) return;

    // 别名里出现、platform 里还没有的来源平台，先补行
    await dbPool.query(`
      INSERT INTO platform
        (name_zh, name_cn, country_code, base_url, fetch_mode, adapter_status, owner, enabled, note, created_at, updated_at, code, short_name)
      SELECT t.name_zh, NULL, NULL, CONCAT('https://', t.host), NULL, 0, 'platform-retire', 1,
             '由 platform_aliases 迁移', UNIX_TIMESTAMP(), UNIX_TIMESTAMP(), t.code, t.short_name
      FROM (
        SELECT a.canonical AS name_zh,
               LEFT(a.platform_code, 32) AS code,
               LEFT(a.canonical, 40) AS short_name,
               MIN(a.host) AS host
          FROM platform_aliases a
         WHERE a.is_active = 1 AND a.kind = 'platform'
           AND NOT EXISTS (
             SELECT 1 FROM platform p
              WHERE p.code = a.platform_code OR p.short_name = a.canonical OR p.name_zh = a.canonical
                 OR (a.host <> '' AND p.base_url LIKE CONCAT('%', a.host, '%'))
           )
         GROUP BY a.canonical, a.platform_code
      ) t
      WHERE NOT EXISTS (SELECT 1 FROM platform p WHERE p.code = t.code OR p.short_name = t.short_name)
    `);

    // 把别名并回 platform.aliases（换行分隔，代码 split）
    await dbPool.query(`
      UPDATE platform p
      JOIN (
        SELECT p2.id, GROUP_CONCAT(DISTINCT a.alias ORDER BY a.alias SEPARATOR '\\n') AS aliases
          FROM platform_aliases a
          JOIN platform p2 ON p2.code = a.platform_code
             OR p2.short_name = a.canonical
             OR p2.name_zh = a.canonical
             OR (a.host <> '' AND p2.base_url LIKE CONCAT('%', a.host, '%'))
         WHERE a.is_active = 1 AND a.kind = 'platform'
         GROUP BY p2.id
      ) x ON x.id = p.id
      SET p.aliases = x.aliases
    `);

    await dbPool.query("DROP TABLE platform_aliases");
  },
};

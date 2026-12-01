/**
 * 服务表「应用直写列」写入入口
 *
 * @module lib/services/notice-public/app-owned
 * @description 服务表转主存储后，有四类列不再由归一管线生成，而是由业务侧直写：
 *
 *              | 列 | 写入者 |
 *              |---|---|
 *              | `title_cn` / `title_en` | 标题翻译（后台批量 + 门户按需） |
 *              | `description_cn` | 商机抽取（中文平台整理） |
 *              | `description_en` | 按需翻译（中文平台整理的英文版，用户 BYOK Key 触发） |
 *              | `timeline` / `delivery_days_required` / `contract_duration_days` / `incoterm` / `payment_terms` | 商机抽取 |
 *
 *              本模块只承载「人工/半人工数据搬运」这一类的写入（商机侧人工中文 →
 *              服务表标题/正文），避免 ops 脚本直接手写 notice_public 绕过门禁。
 *              规则统一为**只填空**：目标列已有内容（人工或翻译结果）时不覆盖。
 */
import type { Pool } from "mysql2/promise";

/** 逐条填空标题（`title_cn`）；已有中文则不写。返回实际写入行数 */
export async function fillEmptyTitleCn(
  pool: Pool,
  rows: ReadonlyArray<{ notice_pk: number; title_cn: string }>,
): Promise<number> {
  let written = 0;
  for (const r of rows) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const [res] = await pool.query(
          `UPDATE notice_public SET title_cn = ?
            WHERE notice_pk = ? AND (title_cn IS NULL OR title_cn = '')`,
          [r.title_cn, r.notice_pk],
        );
        written += Number((res as { affectedRows?: number }).affectedRows ?? 0);
        break;
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code !== "ER_LOCK_DEADLOCK" || attempt === 3) throw err;
        await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
      }
    }
  }
  return written;
}

/**
 * 商机人工正文 → 服务表 `description_cn`（库内搬，只补空或纠正不一致）。
 *
 * 收敛关键：一个公告可能被多条商机匹配（`source_notice_id` 一对多）——
 * `converted_opp_id` 命中的公告只由 converted 语句写（一对一，确定）；
 * `source_notice_id` 命中的公告只由 source 语句写且限定 `converted_opp_id IS NULL`，
 * 并按 `update_time/id` 取唯一一条商机，保证每轮算出的值相同。
 */
export async function fillDescriptionCnFromOpportunities(
  pool: Pool,
): Promise<{ converted: number; source: number }> {
  const convertedSql = `
    UPDATE notice_public p
      JOIN bid_notices n ON n.id = p.notice_pk
      JOIN bid_opportunities o ON o.id = n.converted_opp_id
       SET p.description_cn = o.description_cn
     WHERE o.description_cn IS NOT NULL AND o.description_cn <> ''
       AND CHAR_LENGTH(o.description_cn) > 20
       AND (p.description_cn IS NULL OR p.description_cn = '' OR p.description_cn <> o.description_cn)`;
  const sourceSql = `
    UPDATE notice_public p
      JOIN bid_notices n ON n.id = p.notice_pk
      JOIN bid_opportunities o ON o.id = (
        SELECT o2.id FROM bid_opportunities o2
         WHERE o2.source_notice_id = n.notice_id
           AND o2.description_cn IS NOT NULL AND o2.description_cn <> ''
         ORDER BY o2.update_time DESC, o2.id DESC LIMIT 1)
       SET p.description_cn = o.description_cn
     WHERE n.converted_opp_id IS NULL
       AND CHAR_LENGTH(o.description_cn) > 20
       AND (p.description_cn IS NULL OR p.description_cn = '' OR p.description_cn <> o.description_cn)`;
  const [r1] = await pool.query(convertedSql);
  const [r2] = await pool.query(sourceSql);
  return {
    converted: Number((r1 as { affectedRows?: number }).affectedRows ?? 0),
    source: Number((r2 as { affectedRows?: number }).affectedRows ?? 0),
  };
}

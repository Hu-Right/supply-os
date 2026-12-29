/**
 * 把未发布 RFQ 的当前内容同步到已分配的 notice 聚合。
 * 用于历史 notice 草稿：它们在迁移时只有身份，没有 notice_item / notice_requirement 等子表。
 * 仅处理 draft/need_info/submitted/under_review/approved，不触碰已发布或已关闭项目。
 */
process.loadEnvFile(".env");
import { getPool } from "@/lib/db/pool";
import { syncProjectNoticeDraft } from "@/lib/services/procurement/projection";

const pool = getPool();
try {
  const [rows] = await pool.query(
    `SELECT id FROM procurement_projects
      WHERE notice_pk IS NOT NULL
        AND status IN ('draft','need_info','submitted','under_review','approved')
      ORDER BY id`,
  );
  let ok = 0;
  for (const row of rows as Array<{ id: number }>) {
    const noticeId = await syncProjectNoticeDraft(pool, Number(row.id), Math.floor(Date.now() / 1000));
    if (noticeId) ok++;
    console.log(`project ${row.id} -> notice ${noticeId ?? "MISSING"}`);
  }
  console.log(`synced ${ok}/${(rows as unknown[]).length}`);
} finally {
  await pool.end();
}

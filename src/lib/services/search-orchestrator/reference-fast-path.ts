/**
 * 统一搜索编排器 — 编号/参考号精确匹配快速路径
 * Unified search orchestrator — id / reference exact-match fast path
 *
 * @module server/services/search-orchestrator/reference-fast-path
 * @description q 形似公告编号或参考号时直查服务表精确匹配，命中直接返回，跳过全文检索：
 *              - 纯数字          → notice_pk（用户常直接贴公告编号）
 *              - 其它            → reference 或 notice_id（外部编号）
 *              编号精确查找是"我就要这一条"，因此**不做未过期过滤**——
 *              已截止的公告也要能按编号查到（前端标已截止即可），
 *              否则用户拿着编号搜不到，只能以为数据丢了。
 *              宽表退役后直读 `notice_public`，零映射。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

/**
 * 编号精确匹配。
 * @returns 命中的公告 ID；未命中返回 null
 */
export async function referenceFastPath(pool: Pool, q: string): Promise<number | null> {
  const trimmed = q.trim();
  if (!trimmed) return null;
  try {
    // ① 纯数字 → notice_pk（公告编号）
    if (/^\d{1,10}$/.test(trimmed)) {
      const [rows] = await pool.query(
        `SELECT notice_pk FROM notice_public WHERE notice_pk = ? LIMIT 1`,
        [Number(trimmed)],
      );
      const row = (rows as RowDataPacket[])[0];
      if (row) return Number(row.notice_pk);
    }
    // ② 参考号 / 外部编号精确匹配（notice_id 历史上有撞号，取最新一条）
    //
    // 【2026-11-29 性能事故】下面这条 OR 查询必须加格式闸门才能执行。
    // 原因：`reference` 列没有索引，`reference = ? OR notice_id = ?` 配合
    // `ORDER BY notice_pk DESC LIMIT 1`，优化器会走 PRIMARY 反向扫描——
    // 命中时很快（真参考号实测 0.8s），**无命中时必须扫完 notice_public 全部
    // 69 万行才返回空**（实测 7.5s）。而中文关键词搜索必然无命中，于是每次
    // 普通搜索都先白白付这 7.5 秒：某次 q="招标" 的 total_ms=24546 里，
    // meili 仅 20ms、详情 3.3s，剩下的主力就是这一步。
    //
    // 闸门：参考号是 ASCII 形态（字母/数字 + - _ / .），且不短于 6 字符。
    // 纯数字（公告编号）已在上面的 ① 处理；中文关键词在这里直接放行去全文检索。
    if (!/^[A-Za-z0-9][A-Za-z0-9._\-/]{5,}$/.test(trimmed)) return null;
    const [rows] = await pool.query(
      `SELECT notice_pk FROM notice_public
        WHERE reference = ? OR notice_id = ?
        ORDER BY notice_pk DESC LIMIT 1`,
      [trimmed, trimmed],
    );
    const row = (rows as RowDataPacket[])[0];
    return row ? Number(row.notice_pk) : null;
  } catch {
    return null;
  }
}
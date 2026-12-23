/**
 * 品目骨架路径装载（落点表 → 含全部祖先的节点码串）
 *
 * @module lib/services/commodity/backbone-loader
 * @description 品目路径从 `notice_ugt_label` 读取标签码（L1 主/次标签与已入库深码），
 *              祖先链由下方骨架索引 `pathOf` 展开；不再读 `notice_attribution_nodes` 或 `notice_backbone_nodes`。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { loadBackboneIndex, toBackbonePathColumn } from "./backbone-path";

/** 装载输入：公告内部主键 + 对外公告编号 */
export interface AttributionSourceRow {
  pk: number;
  noticeId: string;
}

/**
 * 批量装载品目骨架路径。
 * @returns noticeId → { backbone }；无落点/无编号的行不在 Map 中（由调用方写 NULL）
 */
export async function loadBackboneMap(
  pool: Pool,
  sources: AttributionSourceRow[],
): Promise<Map<string, { backbone: string }>> {
  if (sources.length === 0) return new Map();
  const byNoticeId = new Map<string, string>();
  for (const s of sources) if (s.noticeId) byNoticeId.set(s.noticeId, s.noticeId);
  const noticeIds = [...byNoticeId.keys()];
  if (noticeIds.length === 0) return new Map();

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT n.source_notice_id AS notice_id, ic.code
       FROM notice n
       JOIN notice_ugt_label ic ON ic.notice_id = n.id
      WHERE n.source_notice_id IN (${noticeIds.map(() => "?").join(",")})`,
    noticeIds,
  );
  const nodesByNotice = new Map<string, string[]>();
  for (const row of rows) {
    const nid = String(row.notice_id);
    const arr = nodesByNotice.get(nid);
    if (arr) arr.push(String(row.code));
    else nodesByNotice.set(nid, [String(row.code)]);
  }

  // 祖先链展开只认骨架树索引（同一条口径）：脏码进 misses，不臆造祖先
  const index = await loadBackboneIndex(<T>(sql: string) => pool.query(sql).then((r) => (r as unknown as T[][])[0]));
  const result = new Map<string, { backbone: string }>();
  for (const nid of noticeIds) {
    const codes = nodesByNotice.get(nid);
    if (!codes || codes.length === 0) {
      result.set(nid, { backbone: "" });
      continue;
    }
    const expanded = index.pathOf(codes).codes;
    result.set(nid, { backbone: expanded.length ? toBackbonePathColumn(expanded) : "" });
  }
  return result;
}

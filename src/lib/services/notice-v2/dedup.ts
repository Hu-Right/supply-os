/**
 * 跨平台重复公告去重核心(回填脚本与每日对账共用)
 *
 * 口径:同国 + 同买方实体 + 同标题精确匹配 + 跨平台 → 同一条标讯。
 * 主从选举:平台等级(platform_dedup_rank)→ published_at 最早 → id 最小。
 * 从行写 merged_into_notice_id = 主行 id;数据零删除,来源可反查。
 * 召回设计:Meili 从行文档保留可搜(多语言召回),折叠只发生在搜索组装层。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { platformDedupRank } from "./dedup-ranks";

export interface DedupGroup {
  cc: string;
  bid: number;
  tk: string;
  cnt: number;
  members: Array<{ id: number; code: string; pub: number }>;
}

/** 找出未合并的跨平台同组(仅 lifecycle=1、已归一公告) */
export async function findOpenGroups(pool: Pool, limit = Infinity): Promise<DedupGroup[]> {
  const [rows] = (await pool.query(
    `SELECT g.cc, g.bid, g.tk, g.cnt, g.members FROM (
        SELECT n.country_code AS cc, n.buyer_id AS bid, LOWER(TRIM(n.title_orig)) AS tk,
               COUNT(*) AS cnt,
               GROUP_CONCAT(
                 CONCAT(n.id, ':', pl.code, ':', COALESCE(n.published_at, n.first_fetched_at, 0))
                 ORDER BY n.id ASC
               ) AS members
          FROM notice n
          LEFT JOIN platform pl ON pl.id = n.platform_id
         WHERE n.lifecycle = 1 AND n.buyer_id IS NOT NULL
           AND n.country_code IS NOT NULL AND n.country_code <> ''
           AND n.title_orig <> ''
           AND n.merged_into_notice_id IS NULL
         GROUP BY n.country_code, n.buyer_id, LOWER(TRIM(n.title_orig))
         HAVING COUNT(DISTINCT n.platform_id) > 1
       ) g LIMIT ?`,
    [limit === Infinity ? 2147483647 : limit],
  )) as unknown as [Array<Record<string, unknown>>, unknown];

  return (rows as Array<Record<string, unknown>>).map((r) => ({
    cc: String(r.cc ?? ""),
    bid: Number(r.bid ?? 0),
    tk: String(r.tk ?? ""),
    cnt: Number(r.cnt ?? 0),
    members: String(r.members ?? "")
      .split(",")
      .filter(Boolean)
      .map((s) => {
        const [id, code, pub] = s.split(":");
        return { id: Number(id), code, pub: Number(pub) };
      }),
  }));
}

/** 组内选举主行;返回 [updates(从行,主行), primaryId] */
export function electGroup(
  g: DedupGroup,
): { updates: Array<[number, number]>; primaryId: number } | null {
  const members = g.members.map((m) => ({ ...m, rank: platformDedupRank(m.code) }));
  members.sort((x, y) => x.rank - y.rank || x.pub - y.pub || x.id - y.id);
  if (members.length < 2) return null;
  const primary = members[0];
  return { primaryId: primary.id, updates: members.slice(1).map((m) => [m.id, primary.id]) };
}

/** 批量写从行标记(幂等:已有标记不动) */
export async function applyMerges(pool: Pool, updates: Array<[number, number]>): Promise<number> {
  let n = 0;
  for (let i = 0; i < updates.length; i += 500) {
    const chunk = updates.slice(i, i + 500);
    const cases = chunk.map(() => "WHEN ? THEN ?").join(" ");
    const ids = chunk.map((u) => u[1]);
    const [res] = (await pool.query(
      `UPDATE notice SET merged_into_notice_id = CASE id ${cases} END
        WHERE id IN (${ids.map(() => "?").join(",")}) AND merged_into_notice_id IS NULL`,
      [...chunk.flatMap((u) => [u[1], u[0]]), ...ids],
    )) as unknown as [{ affectedRows?: number }, unknown];
    n += Number(res.affectedRows ?? 0);
  }
  return n;
}

/** 主行重选:主行已不活跃(lifecycle≠1)但组内仍有活跃成员 → 把从行们改指向活跃成员中等级最高者 */
export async function reElectRetiredPrimaries(pool: Pool): Promise<number> {
  const [rows] = (await pool.query(
    `SELECT m.merged_into_notice_id AS pid, COUNT(*) cnt,
            SUM(CASE WHEN m.lifecycle = 1 THEN 1 ELSE 0 END) active_cnt
       FROM notice m
      WHERE m.merged_into_notice_id IS NOT NULL
      GROUP BY m.merged_into_notice_id
      HAVING SUM(CASE WHEN m.lifecycle = 1 THEN 1 ELSE 0 END) = 0
         AND EXISTS (SELECT 1 FROM notice p WHERE p.id = m.merged_into_notice_id AND p.lifecycle <> 1)
     LIMIT 10000`,
  )) as unknown as [Array<{ pid: number; cnt: number; active_cnt: number }>, unknown];

  let reElected = 0;
  for (const r of rows) {
    // 从行里选新的主行(活跃成员里等级最高/发布最早);然后原从行互相指向它
    const [cand] = (await pool.query(
      `SELECT n.id, pl.code, COALESCE(n.published_at, n.first_fetched_at, 0) pub
         FROM notice n LEFT JOIN platform pl ON pl.id = n.platform_id
        WHERE n.merged_into_notice_id = ? AND n.lifecycle = 1
        ORDER BY n.id`,
      [r.pid],
    )) as unknown as [Array<{ id: number; code: string; pub: number }>, unknown];
    const members = cand.map((m) => ({ ...m, rank: platformDedupRank(m.code) }));
    members.sort((x, y) => x.rank - y.rank || x.pub - y.pub || x.id - y.id);
    const newPrimary = members[0];
    if (!newPrimary) continue;
    const others = members.slice(1).map((m) => m.id);
    others.push(r.pid); // 旧主行也改指向新主行(旧主行 lifecycle≠1,是历史行)
    for (const id of others) {
      await pool.query(`UPDATE notice SET merged_into_notice_id = ? WHERE id = ?`, [
        newPrimary.id,
        id,
      ]);
    }
    reElected += others.length;
  }
  return reElected;
}

/** 行→card 检索结果的从行折叠(搜索组装用);保持原排序位置,同页去重 */
export function foldIds(
  rows: Array<{ id: number; m: number | null }>,
  ids: number[],
): number[] {
  const primaryOf = new Map<number, number | null>();
  for (const r of rows) primaryOf.set(Number(r.id), r.m == null ? null : Number(r.m));
  const out: number[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    const target = primaryOf.get(id);
    const effective = target == null ? id : target;
    if (seen.has(effective)) continue;
    seen.add(effective);
    out.push(effective);
  }
  return out;
}

export type Row = RowDataPacket;

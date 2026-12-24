/**
 * 供应商品目自报落点（source='self_report'）
 * Supplier self-reported commodity landing nodes
 *
 * @module lib/services/commodity/supplier-self-report
 * @description 归属人在企业信息编辑页勾选「主营产品（按品目树）」后，更新该供应商的
 *              `supplier_backbone_interests` 品目码集合。门户自报与后台人工校对改的是**同一套码**：
 *              谁最后保存就整套替换，`source` 只表示最后写入来源，不按来源并存多份。
 *              本服务保证三件事：
 *              1. 落点精准（宁缺毋滥）：只收形制合法（2~5 级）且**树里真实存在**的码；
 *                 换不出的丢弃并在返回值 `dropped` 点名，绝不写一条指向不存在节点的脏落点。
 *              2. 幂等替换：以「提交的集合」为准整套替换该供应商品目码，重复提交结果一致。
 *              3. 完整行：写 `code_id`、`level1_id..level5_id` 与 `is_primary`，与后台人工校对写出的
 *                 行结构一致；后台按层级 id 的子树筛选才能命中门户自报的码。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { commodityNodeChain, commodityNodeLevel } from "./tree";

/** 自报来源标识：兴趣表 source 列的取值，也是本服务一切读写的隔离边界 */
export const SELF_REPORT_SOURCE = "self_report";
/**
 * 自报是权威口径，给一个稳定的高档权重供推荐排序（不做行为累加，LEAST 封顶用不上）。
 * 量级与既有行为来源（unlock 2.5 / subscribe 2.0）同档偏上，表达"用户亲口确认"。
 */
const SELF_REPORT_WEIGHT = 3.0;
/** 自报最高置信：由归属人点选确认，非推断 */
const SELF_REPORT_CONFIDENCE = 1.0;
/** 落点层级下限：L1 大类太粗（等于声称整个大类都能做），不允许只报大类 */
const MIN_LEVEL = 2;
/** 单个供应商自报上限：防止异常入参把兴趣表灌爆（编辑页人手挑不出这么多） */
const MAX_NODES = 50;

/** 一条自报落点（回填 chips 展示用；双语名优先取树上的权威值，兴趣表 name 作旧码兜底） */
export interface SupplierSelfReportNode {
  code: string;
  nameZh: string;
  nameEn: string;
}

/**
 * 归一入参：字符串 trim、形制判定（`commodityNodeLevel` 2~5 级）、去重、截上限。
 * 脏码 / L1 / 空一律剔除，不猜一个看起来合理的节点出来（形制判定复用 tree.ts 单一入口）。
 */
function normalizeCodes(input: Iterable<unknown>): string[] {
  const seen = new Set<string>();
  for (const raw of input) {
    const code = typeof raw === "string" ? raw.trim() : "";
    if (!code || seen.has(code)) continue;
    if (commodityNodeLevel(code) < MIN_LEVEL) continue;
    seen.add(code);
    if (seen.size >= MAX_NODES) break;
  }
  return [...seen];
}

/**
 * 一次点查骨架树，只回「真实存在且 status=1」的码（附权威 name_zh / level）。
 * 走 `code`（uk_code）等值 IN，不载整棵树——自报是低频小批量写入，不值得触发 15s 全树索引载入。
 */
interface ResolvedSelfReportNode {
  nameZh: string;
  level: number;
  codeId: number;
  levelIds: string[];
}

async function resolveExisting(
  pool: Pool,
  codes: readonly string[],
): Promise<Map<string, ResolvedSelfReportNode>> {
  const out = new Map<string, ResolvedSelfReportNode>();
  if (codes.length === 0) return out;
  // BB1：祖先链由码前缀唯一决定；一次查询补齐候选及全部祖先的节点 id
  const chainCodes = new Set<string>();
  for (const code of codes) {
    for (const part of commodityNodeChain(code)) if (part) chainCodes.add(part);
  }
  const [rows] = await pool.query(
    `SELECT id, code, name_zh, level FROM commodity_backbone
      WHERE code IN (${[...chainCodes].map(() => "?").join(",")}) AND status = 1`,
    [...chainCodes],
  );
  const byCode = new Map<string, { id: number; nameZh: string; level: number }>();
  for (const r of rows as RowDataPacket[]) {
    byCode.set(String(r.code ?? ""), {
      id: Number(r.id),
      nameZh: String(r.name_zh ?? ""),
      level: Number(r.level),
    });
  }
  for (const code of codes) {
    const row = byCode.get(code);
    if (!row) continue;
    const chain = commodityNodeChain(code);
    const levelIds = chain.map((part) => byCode.get(part)?.id ? String(byCode.get(part)!.id) : "");
    // 祖先链缺失时宁可不落，避免写入半截层级导致后台子树筛选误判
    if (!levelIds.slice(0, row.level).every(Boolean)) continue;
    out.set(code, { nameZh: row.nameZh, level: row.level, codeId: row.id, levelIds });
  }
  return out;
}

export interface SelfReportReplaceResult {
  /** 实际落库的码（形制合法且树里存在，去重后） */
  stored: string[];
  /** 形制合法但树里查无此码而被丢弃的码（不静默——交调用方打日志点名） */
  dropped: string[];
}

/**
 * 用给定节点码集合「替换」该供应商的 self_report 落点：删未选、ODKU 已选，幂等。
 * supplierId 非法（非正整数）直接返回空结果，不写库、不抛。
 */
export async function replaceSupplierSelfReport(
  pool: Pool,
  supplierId: number,
  nodeCodes: Iterable<unknown>,
): Promise<SelfReportReplaceResult> {
  const sid = Number(supplierId);
  if (!Number.isInteger(sid) || sid <= 0) return { stored: [], dropped: [] };

  const normalized = normalizeCodes(nodeCodes);
  const existing = await resolveExisting(pool, normalized);

  const stored: string[] = [];
  const dropped: string[] = [];
  for (const code of normalized) {
    if (existing.has(code)) stored.push(code);
    else dropped.push(code);
  }

  // 门户自报 = 当前品目码集合：整套替换（含后台旧校对行），不再按来源并存
  await pool.query(
    `DELETE FROM supplier_backbone_interests WHERE supplier_table = 'supplier' AND supplier_id = ?`,
    [sid],
  );
  if (stored.length === 0) return { stored, dropped };

  // 写完整行：祖先 id / 主标签与后台 saveSupplierCodes 保持同一行结构
  const valuesSql = stored.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())").join(", ");
  const params: unknown[] = [];
  for (let i = 0; i < stored.length; i++) {
    const code = stored[i];
    const meta = existing.get(code)!;
    params.push(
      "supplier",
      sid,
      meta.codeId,
      code,
      meta.nameZh,
      meta.level,
      meta.levelIds[0] ?? "",
      meta.levelIds[1] ?? "",
      meta.levelIds[2] ?? "",
      meta.levelIds[3] ?? "",
      meta.levelIds[4] ?? "",
      SELF_REPORT_SOURCE,
      i === 0 ? 1 : 0,
      SELF_REPORT_WEIGHT,
      SELF_REPORT_CONFIDENCE,
    );
  }
  await pool.query(
    `INSERT INTO supplier_backbone_interests
       (supplier_table, supplier_id, code_id, code, name, level,
        level1_id, level2_id, level3_id, level4_id, level5_id,
        source, is_primary, weight, confidence, created_at, updated_at)
     VALUES ${valuesSql}`,
    params,
  );

  return { stored, dropped };
}

/**
 * 读回某供应商当前的品目码集合（编辑页回填用）。与后台人工校对读同一套，不限来源。
 * supplierId 非法返回空数组，不抛。
 */
export async function listSupplierSelfReport(
  pool: Pool,
  supplierId: number,
): Promise<SupplierSelfReportNode[]> {
  const sid = Number(supplierId);
  if (!Number.isInteger(sid) || sid <= 0) return [];
  const [rows] = await pool.query(
    `SELECT i.code, i.name,
            b.name_zh AS tree_name_zh, b.name_en AS tree_name_en
       FROM supplier_backbone_interests i
       LEFT JOIN commodity_backbone b ON b.code = i.code
      WHERE i.supplier_table = 'supplier' AND i.supplier_id = ? AND i.code <> ''
      ORDER BY i.is_primary DESC, i.code`,
    [sid],
  );
  return (rows as RowDataPacket[]).map((r) => ({
    code: String(r.code ?? ""),
    // 树上查得到就以树为准（名称可能已修订）；树外旧码保留兴趣表快照，不丢展示。
    nameZh: String(r.tree_name_zh || r.name || ""),
    nameEn: String(r.tree_name_en || ""),
  }));
}

/**
 * 迁移 109 · 认证字典下线中国侧证书（含已申报 tags 清理）
 *
 * @module lib/db/migrations/109-diag-retire-cn-certifications
 * @description 2026-12-11 用户拍板（ADR-0029）：ADR-0028 只把 `CN` 从目标市场摘掉、
 *              清空了中国侧证书的 `requirement_kind`，但证书本身仍留在字典里，
 *              能力档案下拉与采购方证书选择器都还能选到。本迁移把这一步做完：
 *
 *              1. 识别中国侧字典行：`scope` 含 `CN`（当前 5 条：CCC / CQC / NMPA /
 *                 ORGANIC-CN / GJB9001；按 scope 动态识别，不硬编码 code，避免漏掉
 *                 后来补录的同市场条目）；
 *              2. 清理供应商已申报的 `supplier.certification_tags`（JSON 数组）与
 *                 `certification_meta`（JSON 对象）里的这些 code（大小写不敏感）；
 *                 `data_quality_score` 是 STORED 生成列，会随 tags 更新自动重算；
 *              3. 物理删除字典行（`supplier_certifications`）。删除而非 `is_active=0`：
 *                 用户口径是「彻底移掉」，且字典没有外键引用（tags/meta 是 code 快照，
 *                 诊断/采购单里的资质明细是 JSON 快照），删行不会产生悬空外键。
 *
 *              不动的数据：`supplier.certification`（varchar 旧列，2026-11-19 已停写，
 *              只用于查重权重）；`procurement_lots.qualification_requirements_json`
 *              等业务单据里的历史快照（买家当时选了什么是事实，不在本次静默改写）。
 *
 *              幂等：识别不到 CN 行时直接返回；tags/meta 清理与 DELETE 均可重复执行。
 *              回滚：字典行可从 `a48a82ee`（150 条种子）重放，见 ADR-0029。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { Migration } from "./runner";

/** JSON 列可能是字符串（驱动差异）或已解析值；解析失败一律按空处理 */
function parseJson(raw: unknown): unknown {
  if (raw == null) return null;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

export const migration: Migration = {
  version: 109,
  name: "diag_retire_cn_certifications",
  async up(dbPool: Pool): Promise<void> {
    // 1) 按 scope 精确识别中国侧字典行（scope 可能是逗号多值，如 "CN,global"）
    const [certRows] = await dbPool.query<RowDataPacket[]>(
      `SELECT id, code FROM supplier_certifications
        WHERE FIND_IN_SET('CN', REPLACE(UPPER(scope), ' ', '')) > 0`,
    );
    const rows = (certRows as Array<{ id?: unknown; code?: unknown }>)
      .map((r) => ({ id: Number(r.id), code: String(r.code ?? "").trim().toUpperCase() }))
      .filter((r) => r.id > 0 && r.code);
    if (rows.length === 0) return;

    const retired = new Set(rows.map((r) => r.code));

    // 2) 清供应商已申报的 tags / meta（只更新真的有命中的行，避免全表无意义写入）
    const [supRows] = await dbPool.query<RowDataPacket[]>(
      `SELECT id, certification_tags, certification_meta FROM supplier
        WHERE certification_tags IS NOT NULL OR certification_meta IS NOT NULL`,
    );
    let touched = 0;
    for (const row of supRows as Array<{
      id?: unknown;
      certification_tags?: unknown;
      certification_meta?: unknown;
    }>) {
      const tagsRaw = parseJson(row.certification_tags);
      const tagList = Array.isArray(tagsRaw)
        ? tagsRaw.map((t) => String(t ?? "").trim()).filter(Boolean)
        : [];
      const keptTags = tagList.filter((t) => !retired.has(t.toUpperCase()));

      const metaRaw = parseJson(row.certification_meta);
      const meta =
        metaRaw && typeof metaRaw === "object" && !Array.isArray(metaRaw)
          ? (metaRaw as Record<string, unknown>)
          : {};
      const keptMeta = Object.fromEntries(
        Object.entries(meta).filter(([key]) => !retired.has(key.toUpperCase())),
      );

      const tagsChanged = keptTags.length !== tagList.length;
      const metaChanged = Object.keys(keptMeta).length !== Object.keys(meta).length;
      if (!tagsChanged && !metaChanged) continue;

      await dbPool.query(
        "UPDATE supplier SET certification_tags = ?, certification_meta = ? WHERE id = ?",
        [JSON.stringify(keptTags), JSON.stringify(keptMeta), Number(row.id)],
      );
      touched += 1;
    }

    // 3) 物理删除字典行
    await dbPool.query(
      "DELETE FROM supplier_certifications WHERE id IN (?)",
      [rows.map((r) => r.id)],
    );
    console.log(
      `[migration 109] 下线中国侧证书 ${rows.length} 条（${[...retired].join(",")}），清理供应商 tags/meta ${touched} 家`,
    );
  },
};

/**
 * 采购项目的明细/标包（整包替换）
 *
 * @module lib/services/procurement/projects-items
 * @description 从 projects.ts 拆出：明细与标包的整包替换（仅草稿/需补充态），
 *              line_no 按传入顺序重排。只查状态列，避免与主服务循环依赖。
 */
import type { Pool } from "mysql2/promise";
import { PROJECT_STATUS } from "@/shared/constants/procurement";
import { syncProjectNoticeDraft } from "./projection";
export interface ItemInput {
  lotNo?: string | null;
  nameZh: string;
  nameEn?: string | null;
  spec?: string | null;
  quantity?: number | string | null;
  qtyUnit?: string | null;
  ugtCode?: string | null;
  attributes?: unknown;
  alternativesAllowed?: boolean;
}

export interface LotInput {
  lotNo: string;
  title: string;
  scopeNote?: string | null;
  qualificationRequirements?: string | null;
  qualificationRequirementsJson?: unknown;
  technicalRequirements?: string | null;
  acceptanceMethod?: string | null;
  warrantyTerms?: string | null;
  deliveryDays?: number | null;
  deliveryNote?: string | null;
  awardMethod?: string | null;
  awardNote?: string | null;
}

/**
 * 明细/标包整包替换（仅草稿/需补充态）：草稿期自由增删，提交后冻结。
 * line_no 按传入顺序重排。
 */
export async function replaceDraftItems(
  db: Pool,
  input: { projectId: number; lots: LotInput[]; items: ItemInput[] },
): Promise<{ ok: true; itemCount: number } | { ok: false; reason: "not_found" | "not_editable" }> {
  const at = Math.floor(Date.now() / 1000);
  const [statusRows] = await db.query(
    "SELECT status FROM procurement_projects_effective WHERE id = ? LIMIT 1",
    [input.projectId],
  );
  const status = (statusRows as Array<{ status: string }>)[0]?.status;
  if (!status) return { ok: false, reason: "not_found" };
  if (status !== PROJECT_STATUS.DRAFT && status !== PROJECT_STATUS.NEED_INFO) {
    return { ok: false, reason: "not_editable" };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("DELETE FROM procurement_items WHERE project_id = ?", [input.projectId]);
    await conn.query("DELETE FROM procurement_lots WHERE project_id = ?", [input.projectId]);

    const lotIds = new Map<string, number>();
    for (const lot of input.lots) {
      const [ins] = await conn.query(
        `INSERT INTO procurement_lots
           (project_id, lot_no, title, scope_note, qualification_requirements,
            qualification_requirements_json,
            technical_requirements, acceptance_method, warranty_terms,
            delivery_days, delivery_note, award_method, award_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.projectId,
          lot.lotNo,
          lot.title,
          lot.scopeNote ?? null,
          lot.qualificationRequirements ?? null,
          lot.qualificationRequirementsJson == null
            ? null
            : JSON.stringify(lot.qualificationRequirementsJson),
          lot.technicalRequirements ?? null,
          lot.acceptanceMethod ?? null,
          lot.warrantyTerms ?? null,
          lot.deliveryDays ?? null,
          lot.deliveryNote ?? null,
          lot.awardMethod ?? null,
          lot.awardNote ?? null,
          at,
        ],
      );
      lotIds.set(lot.lotNo, Number((ins as { insertId?: number }).insertId ?? 0));
    }

    let line = 0;
    for (const it of input.items) {
      line++;
      const lotId = it.lotNo ? (lotIds.get(it.lotNo) ?? null) : null;
      await conn.query(
        `INSERT INTO procurement_items
           (project_id, lot_id, line_no, name_zh, name_en, spec, quantity, qty_unit, ugt_code, attributes, alternatives_allowed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.projectId,
          lotId,
          line,
          it.nameZh,
          it.nameEn ?? null,
          it.spec ?? null,
          it.quantity == null ? 0 : Number(it.quantity),
          it.qtyUnit || "件",
          it.ugtCode || null,
          it.attributes ? JSON.stringify(it.attributes) : null,
          it.alternativesAllowed === false ? 0 : 1,
          at,
        ],
      );
    }

    await conn.query("UPDATE procurement_projects SET updated_at = ? WHERE id = ?", [at, input.projectId]);
    await syncProjectNoticeDraft(conn as unknown as Pool, input.projectId, at);
    await conn.commit();
    return { ok: true, itemCount: line };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * 复制历史采购单为新草稿（F02：复制历史采购单）。
 * 复制主表可编辑字段 + 标包 + 明细（附件不复制，避免重复占用字节库）。
 * 新单编号重新生成，状态 draft，版本归零；所有编辑/提交/签署/核验从零开始。
 */

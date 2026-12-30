/**
 * 采购项目（F02 主表 + F03 明细）
 * @module lib/services/procurement/projects
 *
 * @description 需求填报的写路径：创建（编号即生成）、编辑（仅 draft/need_info）、
 *              提交（=确认最终版本：冻结 revision 快照 + version_no+1，流程第 3 步）、
 *              工作台列表、公开广场列表。明细（items）随主表编辑接口整包替换
 *              （草稿期自由增删，提交后冻结）。
 */
import { createHash } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { PROJECT_STATUS, PROJECT_REF_PREFIX, PROCUREMENT_METHOD_AVAILABLE } from "@/shared/constants/procurement";
import { formatProjectReference } from "./reference";
import { transitionProjectWithin, type TxLike } from "./lifecycle";
import { isBuyerPublishable } from "./buyers";
import {
  PROJECT_EDITABLE_COLUMNS,
  missingSubmitFields,
  normalizeProjectFields,
  overlongProcurementNarrativeFields,
  type ProcurementNarrativeField,
  type ProjectRow,
  type SubmitMissingField,
} from "./projects-types";
export * from "./projects-types";
export * from "./projects-lists";
export * from "./project-removal";
import { carryMethodDecisionToVersion } from "./method-decision";
import { carryTenderConfigToVersion } from "./tender-config";
import {
  findActiveDuplicate,
  findActiveDuplicateById,
  type DuplicateRequirement,
} from "./duplicates";
import { createPlatformNoticeDraft } from "./notice-drafts";
import { syncProjectNoticeDraft } from "./projection";
import { overlayProjectNotice } from "./notice-overlay";
import { NOTICE_REQUIREMENT_FIELD_TITLES } from "./notice-fields";
import type { FilePackDoc } from "./platform-file-pack";
export { overlayProjectNotice } from "./notice-overlay";

/** 这些字段的唯一事实源是 notice 主表，不再写入 procurement_projects。 */
const NOTICE_MAIN_FIELDS = new Set([
  "title_zh", "title_en", "background", "incoterm", "payment_terms", "quote_deadline_at",
]);
const NOTICE_REQUIREMENT_FIELDS = new Set(Object.keys(NOTICE_REQUIREMENT_FIELD_TITLES));
const NOTICE_NUMERIC_REQUIREMENT_FIELDS = new Set(["max_price_amount"]);
const NOTICE_LABEL_FIELDS = new Set(["primary_ugt_code"]);
const NOTICE_COUNTRY_FIELDS = new Set(["delivery_country_code"]);


export async function getProjectById(db: Pool, projectId: number): Promise<ProjectRow | null> {
  const [rows] = await db.query("SELECT * FROM procurement_projects_effective WHERE id = ? LIMIT 1", [projectId]);
  return overlayProjectNotice(db, ((rows as ProjectRow[])[0] ?? null) || null);
}

/** 归属校验：项目必须属于该账号的采购主体 */
export async function isProjectOwnedBy(db: Pool, projectId: number, userId: number): Promise<boolean> {
  const [rows] = await db.query(
    `SELECT p.id FROM procurement_projects_effective p
      JOIN procurement_buyers b ON b.id = p.buyer_id
      WHERE p.id = ? AND b.user_id = ? LIMIT 1`,
    [projectId, userId],
  );
  return (rows as RowDataPacket[]).length > 0;
}

export interface CreateProjectInput {
  buyerId: number;
  at?: number;
}

/**
 * 创建需求草稿：编号立即生成（OSPR-{年}-{id}，先 PENDING 占位同事务回填，防并发撞号）。
 */
export async function createProject(db: Pool, input: CreateProjectInput): Promise<{ projectId: number; reference: string }> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [ins] = await conn.query(
      `INSERT INTO procurement_projects (buyer_id, reference, status, purpose, created_at, updated_at)
       VALUES (?, 'PENDING', 'draft', 'real', ?, ?)`,
      [input.buyerId, at, at],
    );
    const projectId = Number((ins as { insertId?: number }).insertId ?? 0);
    const reference = formatProjectReference(projectId, at);
    await conn.query("UPDATE procurement_projects SET reference = ? WHERE id = ?", [reference, projectId]);
    const noticeId = await createPlatformNoticeDraft(conn as unknown as Pool, { reference, at });
    if (noticeId > 0) {
      await conn.query("UPDATE procurement_projects SET notice_pk = ? WHERE id = ?", [noticeId, projectId]);
    }
    await conn.commit();
    return { projectId, reference };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export interface UpdateProjectInput {
  projectId: number;
  at?: number;
  /** 列名或 camelCase 键均可（内部经 normalizeProjectFields 归一） */
  fields: Record<string, unknown>;
}

/** 深度冻结哈希：主表可编辑列 + 明细 + 附件清单的 canonical JSON */
function snapshotHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

/**
 * 编辑需求（仅 draft / need_info；rejected 概念并入 need_info——云境要求补充后重提）。
 * PATCH 语义：只更新传入字段；空串一律转 NULL（防"只改一个字段把其他清空"以外的脏写）。
 * 采购方式（method）仅放行当前开放方式（PROCUREMENT_METHOD_AVAILABLE），
 * 传未开放/非法值返回 invalid_method 而非静默丢弃。
 * 返回 changed 字段数。
 */
export async function updateProject(
  db: Pool,
  input: UpdateProjectInput,
): Promise<{
  ok: true;
  changed: number;
} | {
  ok: false;
  reason: "not_found" | "not_editable" | "invalid_method" | "text_too_long";
  fields?: ProcurementNarrativeField[];
}> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const fields = normalizeProjectFields(input.fields);
  // 采购方式显式校验：未开放/非法值直接拒绝而非静默丢弃（防止「静默丢字段」回归）
  if (fields.method !== undefined && !PROCUREMENT_METHOD_AVAILABLE.includes(String(fields.method))) {
    return { ok: false, reason: "invalid_method" };
  }
  const overlong = overlongProcurementNarrativeFields(fields);
  if (overlong.length > 0) return { ok: false, reason: "text_too_long", fields: overlong };
  const row = await getProjectById(db, input.projectId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== PROJECT_STATUS.DRAFT && row.status !== PROJECT_STATUS.NEED_INFO) {
    return { ok: false, reason: "not_editable" };
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  let changed = 0;
  for (const col of PROJECT_EDITABLE_COLUMNS) {
    if (fields[col] === undefined) continue;
    if (
      NOTICE_MAIN_FIELDS.has(col)
      || NOTICE_REQUIREMENT_FIELDS.has(col)
      || NOTICE_NUMERIC_REQUIREMENT_FIELDS.has(col)
      || NOTICE_LABEL_FIELDS.has(col)
      || NOTICE_COUNTRY_FIELDS.has(col)
    ) {
      changed++;
      continue;
    }
    const raw = fields[col];
    sets.push(`\`${col}\` = ?`);
    // JSON 列：对象/数组先序列化（MySQL 不接受对象绑定）
    params.push(
      raw === ""
        ? null
        : col === "compliance" && raw !== null && typeof raw === "object"
          ? JSON.stringify(raw)
          : raw,
    );
    changed++;
  }
  if (changed === 0) return { ok: true, changed: 0 };

  sets.push("updated_at = ?");
  params.push(at, input.projectId);
  await db.query(`UPDATE procurement_projects SET ${sets.join(", ")} WHERE id = ?`, params);
  // 迁移期：表单改动同时落到同一 notice 草稿；发布仍以 notice 聚合为准。
  try {
    await syncProjectNoticeDraft(db, input.projectId, at, fields);
  } catch (err) {
    console.warn("[procurement] notice 草稿同步失败:", (err as Error).message);
  }
  return { ok: true, changed };
}

/**
 * 提交 = 确认最终版本（流程第 3 步）：冻结 revision 快照（主表+明细+附件清单）、
 * version_no+1、状态 draft/need_info → submitted（经状态机，同事务）。
 * 主品类快照：取第一条明细的 UGT 码（匹配/检索/投影用）。
 *
 * 【资格前置 2026-11-14】提交前校验采购主体是否已认证（与发布闸同一口径
 * `isBuyerPublishable`）。原实现只有发布闸在审核通过那一刻校验，于是未认证主体
 * 可以把需求一路填到第 6 步、签完授权书、等审核员点"通过"才被打回——整条流程白走。
 * 这里前移到提交动作：草稿依然随存随改，但"提交"这一步必须持证。
 * 放在公告字段校验之后：内容是否完备比资格更贴手边，两者都在写入之前，均无副作用。
 */
export async function submitProject(
  db: Pool,
  input: {
    projectId: number;
    confirmedBy: number;
    listConsistencyConfirmed?: boolean;
    generatedDocs?: FilePackDoc[];
    at?: number;
  },
): Promise<
  | { ok: true; status: string; versionNo: number; reference: string }
  | {
      ok: false;
      reason:
        | "not_found"
        | "not_editable"
        | "buyer_not_verified"
        | "missing_fields"
        | "text_too_long"
        | "duplicate_linked"
        | "missing_purchase_list"
        | "missing_procurement_file"
        | "consistency_required";
      fields?: Array<SubmitMissingField | ProcurementNarrativeField>;
      duplicate?: DuplicateRequirement;
    }
> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT * FROM procurement_projects_effective WHERE id = ? FOR UPDATE", [input.projectId]);
    const row = (rows as ProjectRow[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    await overlayProjectNotice(conn as unknown as Pool, row);
    if (row.status !== PROJECT_STATUS.DRAFT && row.status !== PROJECT_STATUS.NEED_INFO) {
      await conn.rollback();
      return { ok: false, reason: "not_editable" };
    }

    const overlong = overlongProcurementNarrativeFields(row);
    if (overlong.length > 0) {
      await conn.rollback();
      return { ok: false, reason: "text_too_long", fields: overlong };
    }

    const [items] = await conn.query(
      "SELECT * FROM procurement_items WHERE project_id = ? ORDER BY lot_id, line_no",
      [input.projectId],
    );
    const itemList = items as RowDataPacket[];
    // 主品类快照：第一条明细的 UGT 码（提交查重与匹配/检索/投影共用）
    const firstUgt = String((itemList[0] as { ugt_code?: string | null })?.ugt_code ?? "").trim()
      || String(row.primary_ugt_code ?? "").trim()
      || null;

    // 页面 `*` 字段与 API 同口径：直接调接口也不能提交缺项需求
    const missingFields = missingSubmitFields(
      row,
      itemList as Array<{
        name_zh?: string;
        ugt_code?: string;
        spec?: string;
        quantity?: number | string | null;
        qty_unit?: string;
        lot_id?: number | null;
      }>,
      at,
    );
    if (missingFields.length > 0) {
      await conn.rollback();
      return { ok: false, reason: "missing_fields", fields: missingFields };
    }

    // 资格前置：未认证主体不得提交（草稿不受影响，见函数头注释）
    const [buyerRows] = await conn.query("SELECT status FROM procurement_buyers WHERE id = ? LIMIT 1", [
      row.buyer_id,
    ]);
    const buyerStatus = String((buyerRows as Array<{ status: string }>)[0]?.status ?? "");
    if (!isBuyerPublishable({ status: buyerStatus })) {
      await conn.rollback();
      return { ok: false, reason: "buyer_not_verified" };
    }
    if (input.listConsistencyConfirmed !== true) {
      await conn.rollback();
      return { ok: false, reason: "consistency_required" };
    }
    const [purchaseListRows] = await conn.query(
      `SELECT id FROM procurement_attachments
        WHERE project_id = ? AND version_no = 0 AND kind = 'purchase_list'
        LIMIT 1`,
      [input.projectId],
    );
    if ((purchaseListRows as RowDataPacket[]).length === 0) {
      await conn.rollback();
      return { ok: false, reason: "missing_purchase_list" };
    }
    const [procurementFileRows] = await conn.query(
      `SELECT id FROM procurement_attachments
        WHERE project_id = ? AND version_no = 0 AND kind IN ('requirement', 'tech_doc')
        LIMIT 1`,
      [input.projectId],
    );
    if ((procurementFileRows as RowDataPacket[]).length === 0) {
      await conn.rollback();
      return { ok: false, reason: "missing_procurement_file" };
    }
    // 同一采购主体的提交串行化：否则两条相同需求可能同时查不到对方而都进入审核。
    await conn.query("SELECT id FROM procurement_buyers WHERE id = ? FOR UPDATE", [row.buyer_id]);
    const duplicateKey = {
      buyerId: Number(row.buyer_id),
      ugtCode: firstUgt ?? "",
      quoteDeadlineAt: Number(row.quote_deadline_at ?? 0),
      titleZh: String(row.title_zh ?? ""),
    };
    const linkedProjectId = Number(row.duplicate_of_project_id ?? 0);
    const existingLink = linkedProjectId
      ? await findActiveDuplicateById(conn, linkedProjectId, duplicateKey)
      : null;
    const duplicate = existingLink ?? await findActiveDuplicate(conn, duplicateKey, input.projectId);
    if (duplicate) {
      if (linkedProjectId !== duplicate.id) {
        await conn.query(
          "UPDATE procurement_projects SET duplicate_of_project_id = ?, updated_at = ? WHERE id = ?",
          [duplicate.id, at, input.projectId],
        );
        await conn.query(
          `INSERT INTO procurement_events
             (project_id, version_no, actor_type, actor_id, kind, payload, created_ts)
           VALUES (?, ?, 'buyer', ?, 'duplicate_linked', ?, ?)`,
          [
            input.projectId,
            Number(row.version_no),
            input.confirmedBy,
            JSON.stringify({
              duplicateOfProjectId: duplicate.id,
              duplicateOfReference: duplicate.reference,
              matchedBy: duplicateKey.ugtCode.trim()
                ? ["buyer_id", "primary_ugt_code", "quote_deadline_at"]
                : ["buyer_id", "title_zh", "quote_deadline_at"],
              buyerId: duplicateKey.buyerId,
              ugtCode: duplicateKey.ugtCode,
              titleZh: duplicateKey.titleZh,
              quoteDeadlineAt: duplicateKey.quoteDeadlineAt,
            }),
            at,
          ],
        );
      }
      await conn.commit();
      return { ok: false, reason: "duplicate_linked", duplicate };
    }
    if (linkedProjectId) {
      // 原需求已经关闭/被退回，或本需求已改正品目/截止时间：旧的重复关联失效，允许重新提交。
      await conn.query(
        "UPDATE procurement_projects SET duplicate_of_project_id = NULL, updated_at = ? WHERE id = ?",
        [at, input.projectId],
      );
    }
    // 平台生成的文件主体/响应格式随当前提交版本一起冻结。文件字节写 upload_files，
    // 附件行写 procurement_attachments（version_no=0，随后统一挂到新版本）。
    const generatedDocs = input.generatedDocs ?? [];
    for (let i = 0; i < generatedDocs.length; i++) {
      const doc = generatedDocs[i];
      const ext = doc.filename.includes(".")
        ? doc.filename.slice(doc.filename.lastIndexOf(".") + 1).toLowerCase()
        : "docx";
      const fileKey = `attach_${input.projectId}_system_${Date.now()}_${i}.${ext}`;
      const fileHash = createHash("sha256").update(doc.buffer).digest("hex");
      await conn.execute(
        `INSERT INTO upload_files (filename, content, content_type, size_bytes, uploaded_by)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE content = VALUES(content), content_type = VALUES(content_type),
                                 size_bytes = VALUES(size_bytes), uploaded_by = VALUES(uploaded_by)`,
        [fileKey, doc.buffer, doc.contentType, doc.buffer.length, input.confirmedBy],
      );
      await conn.execute(
        `INSERT INTO procurement_attachments
           (project_id, version_no, kind, filename, file_key, file_hash, size_bytes, uploaded_by, uploaded_at, lot_no)
         VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          input.projectId,
          doc.kind,
          doc.filename,
          fileKey,
          fileHash,
          doc.buffer.length,
          input.confirmedBy,
          at,
        ],
      );
    }
    const [atts] = await conn.query(
      "SELECT filename, file_key, file_hash, kind, lot_no FROM procurement_attachments WHERE project_id = ? AND version_no = 0",
      [input.projectId],
    );
    const [lots] = await conn.query(
      `SELECT lot_no, title, scope_note, qualification_requirements,
              qualification_requirements_json,
              technical_requirements, acceptance_method, warranty_terms,
              delivery_days, delivery_note, award_method, award_note
         FROM procurement_lots WHERE project_id = ? ORDER BY lot_no`,
      [input.projectId],
    );

    // 快照：主表可编辑字段（去状态/核验列）+ 明细 + 标包 + 附件清单
    const editable: Record<string, unknown> = {};
    for (const col of PROJECT_EDITABLE_COLUMNS) editable[col] = row[col] ?? null;
    const snapshot = {
      project: editable,
      lots: lots as RowDataPacket[],
      items: itemList,
      attachments: atts as RowDataPacket[],
    };
    const contentHash = snapshotHash(snapshot);
    const versionNo = Number(row.version_no) + 1;

    await conn.query(
      `INSERT INTO procurement_revisions (project_id, version_no, snapshot, content_hash, confirmed_by, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [input.projectId, versionNo, JSON.stringify(snapshot), contentHash, input.confirmedBy, at],
    );

    // 附件从草稿态(0)挂到当前确认版本
    await conn.query(
      "UPDATE procurement_attachments SET version_no = ? WHERE project_id = ? AND version_no = 0",
      [versionNo, input.projectId],
    );

    // 方式判定随版本前滚（F08）：draft 期的判定/推荐复制到新版本；无记录合成 passthrough
    await carryMethodDecisionToVersion(
      conn,
      input.projectId,
      versionNo,
      String(row.method ?? "rfq"),
      input.confirmedBy ?? null,
      at,
    );
    // 采购规则配置随版本前滚（§4.5）：无记录则不合成（发布时按方式缺省派生）
    await carryTenderConfigToVersion(conn, input.projectId, versionNo, input.confirmedBy ?? null, at);

    const transition = await transitionProjectWithin(conn as unknown as TxLike, {
      projectId: input.projectId,
      to: PROJECT_STATUS.SUBMITTED,
      actor: "buyer",
      actorId: input.confirmedBy,
      at,
      extraSets: {
        version_no: versionNo,
        submitted_at: at,
      },
    });
    if (!transition.ok) {
      await conn.rollback();
      return { ok: false, reason: "not_editable" };
    }
    await syncProjectNoticeDraft(conn as unknown as Pool, input.projectId, at, {
      primary_ugt_code: firstUgt,
    });

    await conn.commit();
    return {
      ok: true,
      status: transition.status,
      versionNo,
      reference: String(row.reference || `${PROJECT_REF_PREFIX}`),
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}


// ── 列表/详情/广场/明细整包 ────────────────────────────────────────────────────


export async function copyProjectAsDraft(
  db: Pool,
  input: { sourceProjectId: number; buyerId: number; at?: number },
): Promise<{ ok: true; projectId: number; reference: string } | { ok: false; reason: "not_found" }> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [srcRows] = await conn.query(
      "SELECT * FROM procurement_projects_effective WHERE id = ? AND buyer_id = ? LIMIT 1",
      [input.sourceProjectId, input.buyerId],
    );
    const src = (srcRows as ProjectRow[])[0];
    if (!src) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }

    const [ins] = await conn.query(
      `INSERT INTO procurement_projects (buyer_id, reference, status, created_at, updated_at)
       VALUES (?, 'PENDING', 'draft', ?, ?)`,
      [input.buyerId, at, at],
    );
    const projectId = Number((ins as { insertId?: number }).insertId ?? 0);
    const reference = formatProjectReference(projectId, at);

    const copyCols = [...PROJECT_EDITABLE_COLUMNS].filter(
      (c) => !NOTICE_MAIN_FIELDS.has(c) && !NOTICE_REQUIREMENT_FIELDS.has(c)
        && !NOTICE_NUMERIC_REQUIREMENT_FIELDS.has(c) && !NOTICE_LABEL_FIELDS.has(c)
        && !NOTICE_COUNTRY_FIELDS.has(c),
    );
    const sets = copyCols.map((c) => `\`${c}\` = ?`).join(", ");
    // 驱动把 DATE 列读成 Date 对象、JSON 列读成对象：分别转 YYYY-MM-DD 与 JSON 文本后绑定
    const params = copyCols.map((c) => {
      const v = src[c as keyof ProjectRow] ?? null;
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
    });
    await conn.query(
      `UPDATE procurement_projects
          SET ${sets}, reference = ?, status = 'draft', version_no = 0,
              submitted_at = NULL, published_at = NULL, notice_pk = NULL,
              requirement_verify = 'pending', fund_verify = 'unverified', updated_at = ?
        WHERE id = ?`,
      [...params, reference, at, projectId],
    );

    await conn.query(
      `INSERT INTO procurement_lots
         (project_id, lot_no, title, scope_note, qualification_requirements,
          qualification_requirements_json,
          technical_requirements, acceptance_method, warranty_terms,
          delivery_days, delivery_note, award_method, award_note, created_at)
       SELECT ?, lot_no, title, scope_note, qualification_requirements,
              qualification_requirements_json,
              technical_requirements, acceptance_method, warranty_terms,
              delivery_days, delivery_note, award_method, award_note, ?
         FROM procurement_lots WHERE project_id = ?`,
      [projectId, at, input.sourceProjectId],
    );
    await conn.query(
      `INSERT INTO procurement_items
         (project_id, lot_id, line_no, name_zh, name_en, spec, quantity, qty_unit, ugt_code, attributes, alternatives_allowed, created_at)
       SELECT ?, nl.id, i.line_no, i.name_zh, i.name_en, i.spec, i.quantity, i.qty_unit, i.ugt_code, i.attributes, i.alternatives_allowed, ?
         FROM procurement_items i
         LEFT JOIN procurement_lots ol ON ol.id = i.lot_id
         LEFT JOIN procurement_lots nl ON nl.project_id = ? AND nl.lot_no = ol.lot_no
        WHERE i.project_id = ?
        ORDER BY i.lot_id, i.line_no`,
      [projectId, at, projectId, input.sourceProjectId],
    );

    const noticeId = await createPlatformNoticeDraft(conn as unknown as Pool, { reference, at });
    if (noticeId > 0) {
      await conn.query("UPDATE procurement_projects SET notice_pk = ? WHERE id = ?", [noticeId, projectId]);
      const requirementOverrides: Record<string, unknown> = {};
      for (const field of NOTICE_REQUIREMENT_FIELDS) {
        requirementOverrides[field] = src[field as keyof ProjectRow] ?? null;
      }
      requirementOverrides.max_price_amount = src.max_price_amount ?? null;
      requirementOverrides.primary_ugt_code = src.primary_ugt_code ?? null;
      requirementOverrides.delivery_country_code = src.delivery_country_code ?? null;
      await syncProjectNoticeDraft(conn as unknown as Pool, projectId, at, {
        title_zh: src.title_zh,
        title_en: src.title_en,
        background: src.background,
        incoterm: src.incoterm,
        payment_terms: src.payment_terms,
        quote_deadline_at: src.quote_deadline_at,
        ...requirementOverrides,
      });
    }

    await conn.commit();
    return { ok: true, projectId, reference };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** 详情组装：主表+标包+明细+附件+核验记录（时间线）+授权状态 */export interface ProjectDetailBundle {
  project: ProjectRow;
  /** 已关联的重复需求（同一采购主体/主品目/截止时间）；无重复为 null */
  duplicateOf: { id: number; reference: string; titleZh: string; status: string } | null;
  buyerOrgName: string;
  /** 主体核验态（procurement_buyers.status），公开详情的「主体已核验」徽章数据源 */
  buyerStatus: string;
  lots: RowDataPacket[];
  items: RowDataPacket[];
  attachments: RowDataPacket[];
  reviews: RowDataPacket[];
  /** 发布后的补遗/延期公告事件（公开可见，不含内部审核信息） */
  amendments: RowDataPacket[];
  /** 供应商提问与采购方答复（版本绑定；公开面只展示已回答项） */
  questions: RowDataPacket[];
  /** 当前版本配置里的提问截止时间（未配置为 null） */
  qaDeadlineAt: number | null;
  authorization: {
    status: "none" | "pending" | "verified" | "rejected";
    signerName: string | null;
    signedAt: number | null;
  };
}

export async function getProjectBundle(db: Pool, projectId: number): Promise<ProjectDetailBundle | null> {  const project = await getProjectById(db, projectId);
  if (!project) return null;
  // 这些查询互不依赖，并发执行，避免每条 SQL 的隧道/网络往返串行累加。
  const [
    [buyerRows],
    [lots],
    [items],
    [attachments],
    [reviews],
    [amendments],
    [questions],
    [qaRows],
    [authRows],
  ] = await Promise.all([
    db.query(
      "SELECT org_name, status FROM procurement_buyers WHERE id = ? LIMIT 1",
      [project.buyer_id],
    ),
    db.query("SELECT * FROM procurement_lots WHERE project_id = ? ORDER BY lot_no", [projectId]),
    db.query("SELECT * FROM procurement_items WHERE project_id = ? ORDER BY lot_id, line_no", [projectId]),
    db.query(
      "SELECT id, version_no, kind, filename, file_key, file_hash, size_bytes, uploaded_at, lot_no FROM procurement_attachments WHERE project_id = ? ORDER BY id",
      [projectId],
    ),
    db.query(
      "SELECT id, version_no, stage, result, reviewer, note, created_at FROM procurement_reviews WHERE project_id = ? ORDER BY id DESC LIMIT 50",
      [projectId],
    ),
    db.query(
      `SELECT id, kind, payload, created_ts
         FROM procurement_events
        WHERE project_id = ? AND kind IN ('deadline_extended','addendum_published')
        ORDER BY id`,
      [projectId],
    ),
    db.query(
      `SELECT id, user_id, question, status, answer, answered_at, created_at,
              non_substantive_attestation
         FROM procurement_questions
        WHERE project_id = ? AND version_no = ?
        ORDER BY id DESC`,
      [projectId, project.version_no],
    ),
    db.query(
      `SELECT qa_deadline_at
         FROM procurement_tender_configs
        WHERE project_id = ? AND version_no = ?
        ORDER BY id DESC LIMIT 1`,
      [projectId, project.version_no],
    ),
    db.query(
      "SELECT status, signer_name, signed_at FROM procurement_authorizations WHERE project_id = ? AND version_no = ? ORDER BY id DESC LIMIT 1",
      [projectId, project.version_no],
    ),
  ] as const);
  const qaDeadlineAt = Number((qaRows as Array<{ qa_deadline_at?: unknown }>)[0]?.qa_deadline_at ?? 0) || null;
  const authRec = (authRows as RowDataPacket[])[0];
  const duplicateOfProjectId = Number(project.duplicate_of_project_id ?? 0);
  let duplicateOf: ProjectDetailBundle["duplicateOf"] = null;
  if (duplicateOfProjectId > 0) {
    const [duplicateRows] = await db.query(
      `SELECT p.id, p.reference,
              COALESCE(NULLIF(n.title_zh, ''), p.title_zh) AS title_zh, p.status
         FROM procurement_projects_effective p
         LEFT JOIN notice n ON n.id = p.notice_pk
        WHERE p.id = ? LIMIT 1`,
      [duplicateOfProjectId],
    );
    const duplicate = (duplicateRows as RowDataPacket[])[0];
    if (duplicate) {
      duplicateOf = {
        id: Number(duplicate.id),
        reference: String(duplicate.reference ?? ""),
        titleZh: String(duplicate.title_zh ?? ""),
        status: String(duplicate.status ?? ""),
      };
    }
  }
  return {
    project,
    duplicateOf,
    buyerOrgName: String((buyerRows as Array<{ org_name: string }>)[0]?.org_name ?? ""),
    buyerStatus: String((buyerRows as Array<{ status?: string }>)[0]?.status ?? "pending"),
    lots: lots as RowDataPacket[],
    items: items as RowDataPacket[],
    attachments: attachments as RowDataPacket[],
    reviews: reviews as RowDataPacket[],
    amendments: amendments as RowDataPacket[],
    questions: questions as RowDataPacket[],
    qaDeadlineAt,
    authorization: {
      status: authRec ? (String(authRec.status) as "pending" | "verified" | "rejected") : "none",
      signerName: authRec ? String(authRec.signer_name ?? "") : null,
      signedAt: authRec ? Number(authRec.signed_at ?? 0) : null,
    },
  };
}

/**
 * 已确认版本的快照 bundle。
 *
 * 公开面/供应商预览读这份快照，而不是草稿表：采购单在提交时冻结，
 * 发布后即使有人改了草稿表，供应商看到的仍是确认版本。
 * 没有 revision（历史数据）时回退当前 bundle。
 */
export async function getProjectRevisionBundle(
  db: Pool,
  projectId: number,
): Promise<ProjectDetailBundle | null> {
  const bundle = await getProjectBundle(db, projectId);
  if (!bundle) return null;
  const [rows] = await db.query(
    "SELECT snapshot FROM procurement_revisions WHERE project_id = ? ORDER BY version_no DESC LIMIT 1",
    [projectId],
  );
  const raw = (rows as Array<{ snapshot: unknown }>)[0]?.snapshot;
  let snapshot: Record<string, unknown> | undefined;
  try {
    snapshot = typeof raw === "string"
      ? (JSON.parse(raw) as Record<string, unknown>)
      : (raw as Record<string, unknown> | undefined);
  } catch {
    return bundle;
  }
  if (!snapshot) return bundle;
  return {
    ...bundle,
    project: {
      ...bundle.project,
      ...((snapshot.project as Partial<ProjectRow> | undefined) ?? {}),
      // 发布后截止延期是正式补遗事件，公开面必须与 notice/tender 的最新截止一致。
      quote_deadline_at: bundle.project.quote_deadline_at,
      deadline_date: bundle.project.deadline_date,
    },
    lots: (snapshot.lots as ProjectDetailBundle["lots"] | undefined) ?? bundle.lots,
    items: (snapshot.items as ProjectDetailBundle["items"] | undefined) ?? bundle.items,
    attachments: (snapshot.attachments as ProjectDetailBundle["attachments"] | undefined) ?? bundle.attachments,
  };
}

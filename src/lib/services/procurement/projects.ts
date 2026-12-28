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
  type ProjectRow,
  type SubmitMissingField,
} from "./projects-types";
export * from "./projects-types";
export * from "./projects-lists";
export * from "./projects-items";
export * from "./project-removal";
import { carryMethodDecisionToVersion } from "./method-decision";
import { carryTenderConfigToVersion } from "./tender-config";


export async function getProjectById(db: Pool, projectId: number): Promise<ProjectRow | null> {
  const [rows] = await db.query("SELECT * FROM procurement_projects WHERE id = ? LIMIT 1", [projectId]);
  return ((rows as ProjectRow[])[0] ?? null) || null;
}

/** 归属校验：项目必须属于该账号的采购主体 */
export async function isProjectOwnedBy(db: Pool, projectId: number, userId: number): Promise<boolean> {
  const [rows] = await db.query(
    `SELECT p.id FROM procurement_projects p
      LEFT JOIN procurement_buyers b ON b.id = p.buyer_id
      LEFT JOIN partner_accounts a ON a.id = p.partner_account_id
      WHERE p.id = ?
        AND (b.user_id = ? OR (p.source_type = 'partner_agent' AND a.main_user_id = ?))
      LIMIT 1`,
    [projectId, userId, userId],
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
    // title_zh 是 NOT NULL 且无默认值：严格 sql_mode 下必须显式给空串，
    // 否则 INSERT 直接 1364（草稿标题由后续 PATCH 补齐）。
    const [ins] = await conn.query(
      `INSERT INTO procurement_projects (buyer_id, reference, status, title_zh, purpose, created_at, updated_at)
       VALUES (?, 'PENDING', 'draft', '', 'real', ?, ?)`,
      [input.buyerId, at, at],
    );
    const projectId = Number((ins as { insertId?: number }).insertId ?? 0);
    const reference = formatProjectReference(projectId, at);
    await conn.query("UPDATE procurement_projects SET reference = ? WHERE id = ?", [reference, projectId]);
    await conn.commit();
    return { projectId, reference };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export interface CreateAgentProjectInput {
  accountId: number;
  boardId: string;
  buyerName: string | null;
  contactEmail: string | null;
  country: string | null;
  countryCode: string | null;
  at?: number;
}

/**
 * 国家行业代理创建需求草稿：复用主站 RFQ 的同一张 procurement_projects。
 *
 * 代理没有 procurement_buyers 账号，所以 buyer_id=NULL；归属由
 * partner_accounts.main_user_id（当前登录主站账号）校验，见 isProjectOwnedBy。
 * 国家/地区由代理板块预填，source_type 固定 partner_agent，供后续统一审核。
 */
export async function createAgentProject(
  db: Pool,
  input: CreateAgentProjectInput,
): Promise<{ projectId: number; reference: string }> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [ins] = await conn.query(
      `INSERT INTO procurement_projects
        (buyer_id, reference, status, title_zh, purpose, source_type,
         partner_account_id, partner_board_id, buyer_name, buyer_type, contact_email,
         delivery_country, delivery_country_code, authorize_publish, created_at, updated_at)
       VALUES (NULL, 'PENDING', 'draft', '', 'real', 'partner_agent',
               ?, ?, ?, '国家行业代理', ?, ?, ?, 0, ?, ?)`,
      [
        input.accountId,
        input.boardId,
        input.buyerName,
        input.contactEmail,
        input.country,
        input.countryCode,
        at,
        at,
      ],
    );
    const projectId = Number((ins as { insertId?: number }).insertId ?? 0);
    if (!projectId) throw new Error("代理需求草稿创建失败");
    const reference = formatProjectReference(projectId, at);
    await conn.query("UPDATE procurement_projects SET reference = ? WHERE id = ?", [reference, projectId]);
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
} | { ok: false; reason: "not_found" | "not_editable" | "invalid_method" }> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const fields = normalizeProjectFields(input.fields);
  // 采购方式显式校验：未开放/非法值直接拒绝而非静默丢弃（防止「静默丢字段」回归）
  if (fields.method !== undefined && !PROCUREMENT_METHOD_AVAILABLE.includes(String(fields.method))) {
    return { ok: false, reason: "invalid_method" };
  }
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
 * 放在明细校验之后：内容是否完备比资格更贴手边，两者都在写入之前，均无副作用。
 */
export async function submitProject(
  db: Pool,
  input: { projectId: number; confirmedBy: number; at?: number },
): Promise<
  | { ok: true; status: string; versionNo: number; reference: string }
  | {
      ok: false;
      reason: "not_found" | "not_editable" | "empty_items" | "buyer_not_verified" | "missing_fields";
      fields?: SubmitMissingField[];
    }
> {
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT * FROM procurement_projects WHERE id = ? FOR UPDATE", [input.projectId]);
    const row = (rows as ProjectRow[])[0];
    if (!row) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }
    if (row.status !== PROJECT_STATUS.DRAFT && row.status !== PROJECT_STATUS.NEED_INFO) {
      await conn.rollback();
      return { ok: false, reason: "not_editable" };
    }

    const [items] = await conn.query(
      "SELECT * FROM procurement_items WHERE project_id = ? ORDER BY lot_id, line_no",
      [input.projectId],
    );
    const itemList = items as RowDataPacket[];
    if (itemList.length === 0) {
      await conn.rollback();
      return { ok: false, reason: "empty_items" };
    }

    // 页面 `*` 字段与 API 同口径：直接调接口也不能提交缺项需求
    const missingFields = missingSubmitFields(row, itemList as Array<{ name_zh?: string; ugt_code?: string }>);
    if (missingFields.length > 0) {
      await conn.rollback();
      return { ok: false, reason: "missing_fields", fields: missingFields };
    }

    // 资格前置：未认证主体不得提交（草稿不受影响，见函数头注释）。
    // 国家行业代理没有 procurement_buyers 记录，其资格由已生效的代理板块授权承担。
    if (row.source_type !== "partner_agent") {
      const [buyerRows] = await conn.query("SELECT status FROM procurement_buyers WHERE id = ? LIMIT 1", [
        row.buyer_id,
      ]);
      const buyerStatus = String((buyerRows as Array<{ status: string }>)[0]?.status ?? "");
      if (!isBuyerPublishable({ status: buyerStatus })) {
        await conn.rollback();
        return { ok: false, reason: "buyer_not_verified" };
      }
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

    // 主品类快照：第一条明细的 UGT 码
    const firstUgt = String((itemList[0] as { ugt_code?: string | null })?.ugt_code ?? "") || null;

    const transition = await transitionProjectWithin(conn as unknown as TxLike, {
      projectId: input.projectId,
      to: PROJECT_STATUS.SUBMITTED,
      actor: "buyer",
      actorId: input.confirmedBy,
      at,
      extraSets: {
        version_no: versionNo,
        primary_ugt_code: firstUgt,
        submitted_at: at,
      },
    });
    if (!transition.ok) {
      await conn.rollback();
      return { ok: false, reason: "not_editable" };
    }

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
      "SELECT * FROM procurement_projects WHERE id = ? AND buyer_id = ? LIMIT 1",
      [input.sourceProjectId, input.buyerId],
    );
    const src = (srcRows as ProjectRow[])[0];
    if (!src) {
      await conn.rollback();
      return { ok: false, reason: "not_found" };
    }

    const [ins] = await conn.query(
      `INSERT INTO procurement_projects (buyer_id, reference, status, title_zh, created_at, updated_at)
       VALUES (?, 'PENDING', 'draft', '', ?, ?)`,
      [input.buyerId, at, at],
    );
    const projectId = Number((ins as { insertId?: number }).insertId ?? 0);
    const reference = formatProjectReference(projectId, at);

    const copyCols = ["title_zh", ...PROJECT_EDITABLE_COLUMNS.filter((c) => c !== "title_zh")];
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
  buyerOrgName: string;
  /** 主体核验态（procurement_buyers.status），公开详情的「主体已核验」徽章数据源 */
  buyerStatus: string;
  lots: RowDataPacket[];
  items: RowDataPacket[];
  attachments: RowDataPacket[];
  reviews: RowDataPacket[];
  authorization: {
    status: "none" | "pending" | "verified" | "rejected";
    signerName: string | null;
    signedAt: number | null;
  };
}

export async function getProjectBundle(db: Pool, projectId: number): Promise<ProjectDetailBundle | null> {  const project = await getProjectById(db, projectId);
  if (!project) return null;
  const [buyerRows] = await db.query(
    "SELECT org_name, status FROM procurement_buyers WHERE id = ? LIMIT 1",
    [project.buyer_id],
  );
  const [lots] = await db.query("SELECT * FROM procurement_lots WHERE project_id = ? ORDER BY lot_no", [projectId]);
  const [items] = await db.query("SELECT * FROM procurement_items WHERE project_id = ? ORDER BY lot_id, line_no", [projectId]);
  const [attachments] = await db.query(
    "SELECT id, version_no, kind, filename, file_key, file_hash, size_bytes, uploaded_at, lot_no FROM procurement_attachments WHERE project_id = ? ORDER BY id",
    [projectId],
  );
  const [reviews] = await db.query(
    "SELECT id, version_no, stage, result, reviewer, note, created_at FROM procurement_reviews WHERE project_id = ? ORDER BY id DESC LIMIT 50",
    [projectId],
  );
  const [authRows] = await db.query(
    "SELECT status, signer_name, signed_at FROM procurement_authorizations WHERE project_id = ? AND version_no = ? ORDER BY id DESC LIMIT 1",
    [projectId, project.version_no],
  );
  const authRec = (authRows as RowDataPacket[])[0];
  return {
    project,
    buyerOrgName: String((buyerRows as Array<{ org_name: string }>)[0]?.org_name ?? ""),
    buyerStatus: String((buyerRows as Array<{ status?: string }>)[0]?.status ?? "pending"),
    lots: lots as RowDataPacket[],
    items: items as RowDataPacket[],
    attachments: attachments as RowDataPacket[],
    reviews: reviews as RowDataPacket[],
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
    },
    lots: (snapshot.lots as ProjectDetailBundle["lots"] | undefined) ?? bundle.lots,
    items: (snapshot.items as ProjectDetailBundle["items"] | undefined) ?? bundle.items,
    attachments: (snapshot.attachments as ProjectDetailBundle["attachments"] | undefined) ?? bundle.attachments,
  };
}

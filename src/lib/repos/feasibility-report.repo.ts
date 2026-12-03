/**
 * 投标可行性报告 —— 数据访问层
 *
 * @module lib/repos/feasibility-report.repo
 * @description 只操作 4 张新表 + 读取 notice / notice_requirement / supplier /
 *              supplier_diagnosis。业务判定不在这里，保持薄 IO 层。
 */
import type { Pool, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import type {
  CapabilityRowLike,
  DiagnosisRowLike,
  PublicNoticeRowLike,
  RequirementRowLike,
  SupplierRowLike,
} from "../services/feasibility-report/inputs";

export interface ReportHistoryRow {
  id: number;
  input_hash: string;
  prompt_version: string;
  created_at: string;
  decision: string | null;
  score: number | string | null;
  generated_at: string | null;
}

export interface FeasibilityReportRow {
  report_json: unknown;
  input_hash: string;
  prompt_version: string;
  model: string | null;
  created_at: string;
}

export interface VerifiedSupplierRow extends SupplierRowLike {
  supplier_link_status: string | null;
}


/** JSON 数组列（tags）→ 去空字符串数组；脏数据按空处理 */
function parseJsonArray(raw: unknown): string[] {
  const arr = typeof raw === "string" ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw
  if (!Array.isArray(arr)) return []
  return arr.map((v) => String(v ?? "").trim()).filter(Boolean)
}

/** JSON 对象列 → 普通对象；脏数据按空对象处理 */
function parseJsonObject(raw: unknown): Record<string, unknown> {
  const obj = typeof raw === "string" ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw
  return obj && typeof obj === "object" && !Array.isArray(obj) ? (obj as Record<string, unknown>) : {}
}

export class FeasibilityReportRepo {
  constructor(private pool: Pool) {}

  /** 账号绑定的已认证企业（未绑定/未认证返回 null） */
  async findVerifiedSupplierForUser(userId: number): Promise<VerifiedSupplierRow | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT s.id, s.company, s.country, s.industry_code,
              s.verify_status, u.supplier_link_status
         FROM users u
         JOIN supplier s ON s.id = u.supplier_id
        WHERE u.id = ? AND u.supplier_link_status = 'verified'
        LIMIT 1`,
      [userId],
    );
    const row = rows[0];
    return row ? (row as unknown as VerifiedSupplierRow) : null;
  }

  async findSupplierById(supplierId: number): Promise<SupplierRowLike | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, company, country, industry_code, verify_status
         FROM supplier WHERE id = ? LIMIT 1`,
      [supplierId],
    );
    return rows[0] ? (rows[0] as unknown as SupplierRowLike) : null;
  }

  async findDiagnosis(userId: number, supplierId: number): Promise<DiagnosisRowLike | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      // 2026-11-27：ungm_status / mandatory_docs / tender_experience 三列已不在 supplier_diagnosis
      // （前两个在 V3 影子重建时就没建，tender_experience 本轮退役）。
      // 原 SQL 引用它们会抛 ER_BAD_FIELD_ERROR，整条可行性报告链路 500——这里只取实际存在的列。
      `SELECT user_id, supplier_id, company_name, overseas_record, record_evidence,
              english_evidence_level, team_discipline
         FROM supplier_diagnosis WHERE user_id = ? AND supplier_id = ? LIMIT 1`,
      [userId, supplierId],
    );
    return rows[0] ? (rows[0] as unknown as DiagnosisRowLike) : null;
  }

  async getNotice(noticePk: number): Promise<PublicNoticeRowLike | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      // 2026-12-03 切新主表：入参已是 notice.id（详情/报告链路同一 id 语义）；
      // 字段名保持旧形（notice_pk/title/description/…）以免动报告引擎。
      `SELECT n.id AS notice_pk, n.title_orig AS title,
              n.content_orig AS description, n.content_zh AS description_cn,
              n.country_code, n.buyer_name_raw AS buyer_name,
              n.deadline_at AS deadline_ts, FROM_UNIXTIME(n.deadline_at) AS deadline
         FROM notice n WHERE n.id = ? LIMIT 1`,
      [noticePk],
    );
    return rows[0] ? (rows[0] as unknown as PublicNoticeRowLike & { notice_id: string | number }) : null;
  }

  /**
   * 能力行：证书类由 supplier.certification_tags/meta + 150 字典合成（与能力档案同口径），
   * 非证书类读能力表。合成行 id 为负字典 id（报告侧只读不写）。
   */
  async listCapabilityRows(enterpriseId: number): Promise<CapabilityRowLike[]> {
    const [supRows] = await this.pool.query<RowDataPacket[]>(
      "SELECT certification_tags, certification_meta FROM supplier WHERE id = ? LIMIT 1",
      [enterpriseId],
    );
    const sup = (supRows[0] ?? {}) as { certification_tags?: unknown; certification_meta?: unknown };
    const tags = parseJsonArray(sup.certification_tags);
    const meta = parseJsonObject(sup.certification_meta);
    const certRows: CapabilityRowLike[] = [];
    if (tags.length > 0) {
      const [catalog] = await this.pool.query<RowDataPacket[]>(
        "SELECT id, code, name FROM supplier_certifications WHERE is_active = 1 AND is_certificate = 1 AND code IN (?)",
        [tags],
      );
      const byUpper = new Map<string, { id: number; code: string; name: string }>();
      for (const c of catalog as unknown as Array<{ id: number; code: string; name: string }>) {
        byUpper.set(String(c.code).toUpperCase(), c);
      }
      for (const tag of tags) {
        const c = byUpper.get(tag.toUpperCase());
        if (!c) continue;
        const m = (meta[String(c.code)] ?? {}) as { noExpiry?: boolean; validUntil?: string | null };
        certRows.push({
          id: -Number(c.id),
          enterprise_id: enterpriseId,
          capability_type: "certification",
          name: String(c.name),
          value_json: {
            kind: "certification",
            code: String(c.code),
            noExpiry: m.noExpiry === true,
            validUntil: m.validUntil ?? null,
          },
          evidence_refs_json: null,
          confirmation_json: null,
        });
      }
    }
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, enterprise_id, capability_type, name, value_json, evidence_refs_json, confirmation_json
         FROM enterprise_capability_items
        WHERE enterprise_id = ? AND capability_type <> 'certification' ORDER BY id`,
      [enterpriseId],
    );
    return [...certRows, ...(rows as unknown as CapabilityRowLike[])];
  }

  /**
   * 最新生效批次的要求项（无记录返回空数组）。
   *
   * 新体系：notice_requirement 挂 notice_extract；按 notice.active_extract_id 取，
   * 没有 active 时回退最近一次已确认批次。不再读 notice_requirement_items。
   */
  async getLatestRequirements(noticeId: number): Promise<{ version: number; rows: RequirementRowLike[] }> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT r.id, r.notice_id AS notice_pk, r.extract_id AS version, r.seq,
              CASE r.type
                WHEN 1 THEN 'certification' WHEN 2 THEN 'experience' WHEN 3 THEN 'financial'
                WHEN 4 THEN 'personnel' WHEN 5 THEN 'localization' WHEN 6 THEN 'registration'
                WHEN 7 THEN 'technical' WHEN 8 THEN 'commercial' WHEN 9 THEN 'delivery'
                WHEN 10 THEN 'submission' WHEN 11 THEN 'bond' WHEN 12 THEN 'warranty'
                WHEN 13 THEN 'language' ELSE 'other' END AS requirement_type,
              CASE r.importance WHEN 1 THEN 'mandatory' WHEN 2 THEN 'scored' WHEN 3 THEN 'preferred'
                ELSE 'scored' END AS importance,
              r.title, NULL AS value_json, r.raw_text,
              JSON_OBJECT('kind', 'notice_text', 'quote', r.raw_text) AS source_json,
              CASE r.source WHEN 2 THEN 'manual' ELSE 'llm' END AS extraction_method,
              r.confidence, e.prompt_version
         FROM notice_requirement r
         JOIN notice n ON n.id = r.notice_id
         JOIN notice_extract e ON e.id = r.extract_id
        WHERE r.notice_id = ?
          AND r.extract_id = COALESCE(
            n.active_extract_id,
            (SELECT e2.id FROM notice_extract e2
              WHERE e2.notice_id = n.id AND e2.status = 2
              ORDER BY e2.id DESC LIMIT 1))
        ORDER BY r.seq`,
      [noticeId],
    );
    const version = Number((rows as Array<{ version?: unknown }>)[0]?.version ?? 0);
    return { version, rows: rows as unknown as RequirementRowLike[] };
  }

  /** 最新报告（无则 null） */
  async getLatestReport(noticePk: number, enterpriseId: number): Promise<FeasibilityReportRow | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT report_json, input_hash, prompt_version, model, created_at
         FROM feasibility_reports WHERE notice_pk = ? AND enterprise_id = ?
        ORDER BY id DESC LIMIT 1`,
      [noticePk, enterpriseId],
    );
    return rows[0] ? (rows[0] as unknown as FeasibilityReportRow) : null;
  }

  /** 按输入 hash 取缓存报告（同一输入不重复生成） */
  async findReportByHash(
    noticePk: number,
    enterpriseId: number,
    inputHash: string,
  ): Promise<FeasibilityReportRow | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT report_json, input_hash, prompt_version, model, created_at
         FROM feasibility_reports WHERE notice_pk = ? AND enterprise_id = ? AND input_hash = ? LIMIT 1`,
      [noticePk, enterpriseId, inputHash],
    );
    return rows[0] ? (rows[0] as unknown as FeasibilityReportRow) : null;
  }

  /** 写入/覆盖报告（唯一键 notice+enterprise+input_hash） */
  async saveReport(params: {
    noticePk: number;
    enterpriseId: number;
    inputHash: string;
    report: unknown;
    promptVersion: string;
    model: string | null;
  }): Promise<void> {
    await this.pool.execute<ResultSetHeader>(
      `INSERT INTO feasibility_reports
         (notice_pk, enterprise_id, input_hash, report_json, prompt_version, model, status)
       VALUES (?, ?, ?, ?, ?, ?, 'ready')
       ON DUPLICATE KEY UPDATE
         report_json = VALUES(report_json),
         prompt_version = VALUES(prompt_version),
         model = VALUES(model),
         status = 'ready'`,
      [
        params.noticePk,
        params.enterpriseId,
        params.inputHash,
        JSON.stringify(params.report),
        params.promptVersion,
        params.model,
      ],
    );
  }

  /** 报告历史版本（最近 N 条，按时间倒序） */
  async listReports(noticePk: number, enterpriseId: number, limit = 20): Promise<ReportHistoryRow[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, input_hash, prompt_version, created_at,
              JSON_UNQUOTE(JSON_EXTRACT(report_json, '$.verdict.decision')) AS decision,
              JSON_EXTRACT(report_json, '$.verdict.score') AS score,
              JSON_UNQUOTE(JSON_EXTRACT(report_json, '$.meta.generatedAt')) AS generated_at
         FROM feasibility_reports
        WHERE notice_pk = ? AND enterprise_id = ?
        ORDER BY id DESC LIMIT ?`,
      [noticePk, enterpriseId, limit],
    );
    return rows as unknown as ReportHistoryRow[];
  }
}


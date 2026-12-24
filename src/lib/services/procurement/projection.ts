/**
 * 采购需求 → 公告主表的搜索投影（新发布域）
 * @module lib/services/procurement/projection
 *
 * @description 平台 RFQ 投影：只写新主表 `notice`，不再写 `bid_notices` / `notice_public`。
 *              平台单的标题/正文按中文整理写 title_zh/content_zh；检索面与外部标讯同一套 `notice`。
 */
import type { Pool } from "mysql2/promise";
import type { ProjectRow } from "./projects";
import { purgeNoticeSearch } from "@/lib/services/search-visibility/purge";

const SHANGHAI_OFFSET_SEC = 8 * 3600;

/** 秒 → Asia/Shanghai 的 yyyy-MM-dd（服务表 published_date/deadline 都是短日期串） */
export function formatShanghaiDate(sec: number | null | undefined): string | null {
  if (!sec) return null;
  const d = new Date((sec + SHANGHAI_OFFSET_SEC) * 1000);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface ProjectionSource {
  projectId: number;
  noticePk: number | null;
  reference: string;
  buyerOrgName: string;
  buyerUserId: number | null;
  row: ProjectRow;
  description: string;
  /** 需求附件：投影到 notice_doc，公告详情/文件页可见 */
  attachments?: Array<{
    filename: string;
    file_key: string;
    file_hash: string;
    size_bytes: number;
  }>;
}

/** 采购方式 → 公告类型码（与 notice-type 的归一码一致；LTA 不投影为标讯） */
const NOTICE_TYPE_BY_METHOD: Record<string, string> = {
  rfq: "RFQ",
  itb: "ITB",
  rfp: "RFP",
  eoi: "EOI",
};

export function noticeTypeForMethod(method: string | null | undefined): string {
  const key = String(method ?? "").trim().toLowerCase();
  const code = NOTICE_TYPE_BY_METHOD[key];
  // 方式 → 类型码必须显式命中：lta 不投影为标讯（既定口径），未知方式一律拒绝而非回退 RFQ
  //（P0 旧实现缺省回退 "RFQ"，会把 lta/脏值静默投影成询价公告 —— 守护与检索面双重失真）
  if (!code) throw new Error(`PROCUREMENT_METHOD_NOT_PROJECTABLE: ${String(method)}`);
  return code;
}

/** 组装公开描述：项目背景 + 明细清单文本化 */
export function buildPublicDescription(
  row: ProjectRow,
  items: Array<{ name_zh: string; spec: string | null; quantity: string | number | null; qty_unit: string }>,
): string {
  const lines: string[] = [];
  if (row.background) lines.push(String(row.background));
  if (items.length > 0) {
    lines.push("采购明细 / Item list:");
    items.forEach((it, idx) => {
      const spec = it.spec ? `（${it.spec}）` : "";
      lines.push(`${idx + 1}. ${it.name_zh}${spec} × ${it.quantity ?? "-"} ${it.qty_unit}`);
    });
  }
  return lines.join("\n\n") || row.title_zh;
}

const NOTICE_TYPE_TO_NUM: Record<string, number> = {
  ITB: 1, RESTRICTED: 2, RFQ: 3, RFP: 4, RFI: 5, EOI: 6, PQ: 7,
  COMPETITIVE: 8, DIRECT_CONTRACTING: 9, FRAMEWORK: 10, AUCTION: 11,
  DESIGN_CONTEST: 12, OTHER: 13,
};

function countryIso(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  if (s.toLowerCase() === "china") return "CN";
  return null;
}

/** 平台投影行 → notice 字段（平台单没有外部原文，标题/正文都按中文整理写） */
function noticeValues(src: ProjectionSource, publishedAtSec: number): Record<string, unknown> {
  const row = src.row;
  const budgetPublic = Number(row.budget_public) === 1 && row.budget_amount != null;
  const description = src.description;
  const deadline = row.quote_deadline_at ? Number(row.quote_deadline_at) : null;
  // `first_fetched_at` = 首次入库时刻，不取发布时间：与采集器
  // （data_collection/pipeline/projection.py）保持同一口径，供 /api/notices/stats
  // 的 todayNew 直接 COUNT。发布时间仍走 `published_at`。
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    source_notice_id: String(src.reference).slice(0, 100),
    source_url: "",
    title_orig: String(row.title_zh ?? "").slice(0, 500),
    title_zh: String(row.title_zh ?? "").slice(0, 500),
    content_orig: description,
    content_zh: description,
    published_at: publishedAtSec,
    published_precision: 0,
    deadline_at: deadline,
    deadline_precision: 0,
    deadline_state: deadline ? 1 : 0,
    deadline_type: 1,
    country_code: countryIso(row.delivery_country),
    buyer_id: src.buyerUserId ?? null,
    buyer_name_raw: src.buyerOrgName,
    buyer_name_zh: src.buyerOrgName,
    procurement_type: NOTICE_TYPE_TO_NUM[noticeTypeForMethod(row.method)] ?? 0,
    platform_id: 0,
    amount_value: budgetPublic ? String(row.budget_amount) : null,
    amount_currency: budgetPublic ? row.budget_currency : null,
    lifecycle: 1,
    visibility: 1,
    entry_source: 2,
    // 平台采购需求只有审核通过并进入发布链路才会调用本投影；此时平台公告状态=已发布(2)。
    // 后台有效公告口径要求 entry_source=2 的行必须是 rfq_status=2，漏写会被误判为未发布。
    rfq_status: 2,
    first_fetched_at: nowSec,
    last_fetched_at: nowSec,
  };
}

const NOTICE_COLS = [
  "source_notice_id", "source_url", "title_orig", "title_zh", "content_orig", "content_zh",
  "published_at", "published_precision", "deadline_at", "deadline_precision",
  "deadline_state", "deadline_type", "country_code", "buyer_id",
  "buyer_name_raw", "buyer_name_zh", "procurement_type", "platform_id",
  "amount_value", "amount_currency", "lifecycle", "visibility", "entry_source",
  "rfq_status",
  "first_fetched_at", "last_fetched_at",
] as const;

const NOTICE_UPDATE_COLS = NOTICE_COLS.filter(
  (c) => c !== "first_fetched_at",
);

/** 解析 notice.id；不存在返回 0。 */
async function resolveNoticeId(db: Pool, pk: number | null): Promise<number> {
  if (!pk) return 0;
  const [byId] = (await db.query("SELECT id FROM notice WHERE id = ?", [pk])) as unknown as [Array<{ id: number }>, unknown];
  return Number(byId[0]?.id ?? 0);
}

/** 写入/更新平台投影，返回 notice.id。调用方回写 procurement_projects.notice_pk。 */
export async function upsertProjection(
  db: Pool,
  src: ProjectionSource,
  publishedAtSec: number,
): Promise<number> {
  const values = noticeValues(src, publishedAtSec);
  let noticeId = await resolveNoticeId(db, src.noticePk);

  if (noticeId > 0) {
    const sets = NOTICE_UPDATE_COLS.map((c) => `\`${c}\` = ?`);
    const params = NOTICE_UPDATE_COLS.map((c) => values[c] ?? null);
    params.push(noticeId);
    await db.query(`UPDATE notice SET ${sets.join(", ")} WHERE id = ?`, params);
  } else {
    const cols = [...NOTICE_COLS];
    const [result] = await db.query(
      `INSERT INTO notice (${cols.map((c) => `\`${c}\``).join(", ")})
       VALUES (${cols.map(() => "?").join(", ")})`,
      cols.map((c) => values[c] ?? null),
    );
    noticeId = Number((result as { insertId?: number }).insertId ?? 0);
  }

  // 需求附件投影为 notice_doc：公告详情/文件页直接可下载
  await db.query("DELETE FROM notice_doc WHERE notice_id = ? AND kind = 1", [noticeId]);
  const attachments = src.attachments ?? [];
  if (attachments.length > 0) {
    await db.query(
      `INSERT INTO notice_doc
         (notice_id, seq, kind, name, source_url, mime, size_bytes, content_hash, text_status, fetched_at)
       VALUES ?`,
      [attachments.slice(0, 100).map((a, i) => [
        noticeId,
        i,
        1,
        a.filename.slice(0, 500),
        `/api/procurement/attachment-files/${a.file_key}`,
        null,
        a.size_bytes,
        a.file_hash,
        1,
        publishedAtSec,
      ])],
    );
  }
  return noticeId;
}

/** 截止收标：保留公告页，按截止时间自然下架 */
export async function markProjectionClosed(db: Pool, noticePk: number, at: number): Promise<void> {
  const noticeId = await resolveNoticeId(db, noticePk);
  if (!noticeId) return;
  await db.query(
    "UPDATE notice SET deadline_at = ?, deadline_state = 1, last_fetched_at = ? WHERE id = ?",
    [at, at, noticeId],
  );
}

/** 关闭/撤回：软下架 notice，清理搜索侧与守护 */
export async function removeProjection(db: Pool, noticePk: number | null): Promise<void> {
  if (!noticePk) return;
  const noticeId = await resolveNoticeId(db, noticePk);
  if (noticeId > 0) {
    await db.query("UPDATE notice SET lifecycle = 0 WHERE id = ?", [noticeId]);
  }
  // 检索侧同步下架（索引文档 + 节点码倒排 + 缓存）
  await purgeNoticeSearch(db, [noticeId || noticePk]).catch((err: unknown) => {
    console.warn("[procurement] 搜索侧下架失败（继续）:", (err as Error).message);
  });
}

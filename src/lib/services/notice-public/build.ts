/**
 * 公告归一化源读取/构建（notice_public 已退役）。
 *
 * 现在只被 notice 的 ingest 使用：从 bid_notices 读取源行，归一成 notice 入表值。
 * 不再包含 notice_public 的 INSERT/UPDATE/DELETE。
 *
 * 归一化口径：买家/国家/机构类型走 notice-normalize/notice-core（买家实体匹配走
 * buyer/entity-index，以 buyer_alias ⋈ buyer 为唯一权威）；金额/联系方式/标题/
 * 正文分级在本模块内完成，产出即 notice 事实。
 */
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { normalizeTitle, cleanContentText } from "../notice-content/title";
import { normalizeAmount } from "../notice-normalize/amount";
import { normalizeContacts } from "../notice-normalize/phone";
import { resolveCountries } from "../country/resolve";
import { normalizeBuyerCountry } from "../notice-normalize/notice-core";
import { normalizeIndustry } from "../notice-normalize/industry";
import { loadBuyerEntityIndex, resolveBuyerEntity, type BuyerEntityIndex } from "../buyer/entity-index";
import { loadCountryAliasSnapshot } from "../country/alias-store";
import type { CountryAliasSnapshot } from "../country/alias-store";
import { classifyBareContractNotice, normalizeNoticeType } from "../../utils/notice-type";
import { normalizeDocumentRows } from "../../utils/normalize";
import { STABLE_EXPIRED_WHERE, isStablyExpired } from "../../utils/notice-expired";
import {
  parseSourceDateParts,
  sourceDateWallSeconds,
  SOURCE_DATE_PROFILES,
} from "@/shared/utils/notice-datetime/source-date";
import { sanitizeEpochSec } from "@/shared/utils/unixTs";
import { buildShareSummary } from "./share-summary";
import { loadBackboneMap } from "../commodity/backbone-loader";

/** 公告准入谓词（bid_notices 行） */
export const PUBLIC_ADMIT_SQL = `(n.entry_source <> 'platform' OR n.rfq_status IN ('published','closed'))
   AND IFNULL(n.visibility, 'public') = 'public'
   AND NOT ${STABLE_EXPIRED_WHERE}`;

/** 旧服务表列名映射（ingest 仅用于把归一结果对到 notice 字段） */
export const PUBLIC_COLS = [
  "notice_pk", "notice_id", "source_url", "reference",
  "title", "title_cn", "description", "description_cn", "content_level", "industry",
  "published_ts", "deadline_ts", "deadline_state", "deadline_type", "deadline_timezone", "timezone_source",
  "country_code", "country_codes", "notice_type_code",
  "platform_name",
  "buyer_name", "buyer_id", "buyer_name_cn",
  "estimated_value", "currency_code",
  "contacts", "attachments", "external_links",
  "registration_level", "beneficiary_countries",
  "updated_at", "is_opportunity",
  "share_summary", "share_summary_en",
  // 宽表退役（2026-11-28）：英文译文 + 品目骨架路径，与 notice_search 同形制，
  // 让检索/展示读源可以整体切到服务表。列序必须与 baseline.sql 一致（门禁 N2）。
  "title_en", "description_en", "backbone_path",
  // 时间字段（迁移 091，2026-11-29）：列序紧跟 backbone_path，与 baseline 物理列序一致（门禁 N2）。
  //   delivery_days_required / contract_duration_days / timeline 由抽取 pipeline 回填，
  //   构建期先落 NULL（不留假值）；截止时间只保留 deadline_ts 一列。
  "delivery_days_required", "contract_duration_days", "timeline",
] as const;


interface PlatformEntry { code: string; name: string }

/** 平台别名归一键（平台表自己的口径，与买家归一键刻意分开） */
function normalizePlatformKey(raw: unknown): string {
  return String(raw ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** 构建上下文：买家实体索引/平台快照一次性装载，批间复用 */
export interface PublicBuildContext {
  countrySnap: CountryAliasSnapshot;
  platformByHost: Map<string, PlatformEntry>;
  platformByAlias: Map<string, PlatformEntry>;
  /** 买家实体索引（buyer_alias ⋈ buyer；原始写法 → 实体的唯一匹配入口） */
  buyerIndex: BuyerEntityIndex;
}

export async function loadPublicBuildContext(pool: Pool): Promise<PublicBuildContext> {
  const countrySnap = await loadCountryAliasSnapshot(pool);
  const platformByHost = new Map<string, PlatformEntry>();
  const platformByAlias = new Map<string, PlatformEntry>();
  const [rows] = await pool.query(
    `SELECT code, short_name, name_zh, name_cn, base_url, aliases FROM platform`,
  );
  for (const r of rows as RowDataPacket[]) {
    const code = String(r.code ?? "").trim();
    const name = String(r.short_name || r.name_zh || r.name_cn || "").trim();
    if (!code || !name) continue;
    const entry: PlatformEntry = { code, name };
    let host = "";
    try {
      host = new URL(String(r.base_url ?? "")).hostname.toLowerCase().replace(/^www\./, "");
    } catch { /* ignore */ }
    if (host) platformByHost.set(host, entry);
    for (const a of [r.code, r.short_name, r.name_zh, r.name_cn, host, ...String(r.aliases ?? "").split(/\r?\n/)]) {
      const key = normalizePlatformKey(a);
      if (key) platformByAlias.set(key, entry);
    }
  }
  // [2026-10-31 机构口径收敛] 买家实体索引 = 唯一机构匹配口径；旧 agency_aliases 不再参与构建。
  const buyerIndex = await loadBuyerEntityIndex(pool);
  if (buyerIndex.stats.ambiguousKeys > 0) {
    console.warn(
      `[notice-public] buyer 实体索引存在同国同归一键冲突 ${buyerIndex.stats.ambiguousKeys} 组，` +
      `这些写法本轮不解析（保留原始名、进候选队列），待人工合并别名后重建`,
    );
  }
  return { countrySnap, platformByHost, platformByAlias, buyerIndex };
}

function extractUrl(raw: unknown): string {
  const s = String(raw ?? "").trim();
  const m = s.match(/https?:\/\/[^\s]+/i);
  return m ? m[0] : s;
}

function platformOf(ctx: PublicBuildContext, url: unknown, agency: unknown, organization: unknown): PlatformEntry | null {
  let host = "";
  try { host = new URL(extractUrl(url)).hostname.toLowerCase().replace(/^www\./, ""); } catch { /* ignore */ }
  if (host) {
    const exact = ctx.platformByHost.get(host);
    if (exact) return exact;
    for (const [h, e] of ctx.platformByHost) if (host.endsWith(`.${h}`)) return e;
    // 未登记平台：用源站域名兜底，优于 NULL
    return { code: "", name: host };
  }
  for (const raw of [agency, organization]) {
    const key = normalizePlatformKey(raw);
    if (key && ctx.platformByAlias.has(key)) return ctx.platformByAlias.get(key)!;
  }
  return null;
}

/**
 * 构建期宽入口径：任意源值 → UTC 秒。
 *
 * 2026-11-13 收敛：识别交给 `shared/utils/notice-datetime/source-date.ts`（全仓唯一实现）。
 * build profile 保留旧 toEpoch 的三条宽口契约（金样 zero-diff）：
 *   - 数字串 10~13 位直取，>1e11 视为毫秒
 *   - 残尾忽略（`2026-10-19 09:00 (UTC+02:00)` 取前缀、偏移不换算）
 *   - Date.parse 兜底
 * 另保留两条**待退役**的旧口径（阶段 3 处理，见 source-date.ts 的 legacy 说明）：
 *   - ISO 时刻只认 2 位小时（`2:00:00 PM` 只取日期）
 *   - D-Mon 一律丢时分（`31-Dec-2026 23:59` → 当天 00:00）
 */
export function toEpoch(v: unknown): number | null {
  if (v == null || v === "") return null;
  const parts = parseSourceDateParts(
    typeof v === "number" ? v : String(v),
    SOURCE_DATE_PROFILES.build,
  );
  return parts ? sourceDateWallSeconds(parts) : null;
}

/**
 * 输入水位（`bid_notices.update_time` 等）只接受合法 epoch 秒。
 *
 * 主表存在 `YYYYMMDDHHMMSS` 形态的脏值（实测 83 行 = `20261030012753`）：`toEpoch` 会把
 * 11/14 位数字当 epoch 秒原样返回，直接进 `Math.max` 就会写进 `notice_public.updated_at`，
 * 再被 sitemap 的 `lastmod` 与页面 JSON-LD 的 `dateModified` 格式化成「2612 年」。
 * 脏值一律当 0，最终由 `|| now` 兜底。
 */
function toWatermark(v: unknown): number {
  return sanitizeEpochSec(toEpoch(v));
}


function normRegistration(raw: unknown): string | null {
  const s = String(raw ?? "").toLowerCase().replace(/\s+/g, "");
  if (!s) return "unknown";
  if (s.includes("basic") || s.includes("基础")) return "basic";
  if (s.includes("level1") || s.includes("l1")) return "level1";
  if (s.includes("level2") || s.includes("l2")) return "level2";
  if (s.includes("level3") || s.includes("l3")) return "level3";
  if (s.includes("medium")) return "medium";
  if (s.includes("high")) return "high";
  if (s.includes("standard")) return "standard";
  return "unknown";
}

/** 平台默认币种：源库 currency 列大量是占位 CNY，不能直接采用；按平台/国家补。 */
function inferPlatformCurrency(platformName: string | null | undefined): string | null {
  const p = String(platformName ?? "").trim();
  if (p === "EJN Montenegro") return "EUR";
  if (p === "BUTB") return "BYN";
  if (p === "Kyrgyz e-Procurement" || p === "OKMOT") return "KGS";
  if (p === "Mongolia e-Procurement") return "MNT";
  if (p === "TED") return "EUR";
  if (p === "Find a Tender") return "GBP";
  if (p === "UNGM" || p === "World Bank" || p === "ADB" || p === "IFAD") return "USD";
  if (p === "GIZ") return "EUR";
  if (p === "Umucyo") return "RWF";
  if (p === "Türkmennebit") return "TMT";
  if (p === "ITP Iraq") return "IQD";
  if (p === "PPCC Liberia") return "LRD";
  return null;
}

const len = (s: unknown) => String(s ?? "").trim().length;
const echo = (desc: unknown, title: unknown) =>
  String(desc ?? "").trim().slice(0, 25) === String(title ?? "").trim().slice(0, 25);

/** 文件型 URL：外链里命中这些扩展名的，应归入 attachments。 */
const FILE_URL_RE = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv|rtf|odt|ods)(?:[?#]|$)/i;
const isFileUrl = (url: string) => FILE_URL_RE.test(url);

/** 附件去重：同一 URL + 文件名只保留第一条；同一下载入口对应不同文件名时不能合并。 */
function dedupeDocuments(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  return rows.filter((d) => {
    const url = String(d.url ?? "").trim().toLowerCase();
    const name = String(d.name ?? d.title ?? "").trim().toLowerCase();
    const key = url ? `${url}|${name}` : name;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── 输入行装载：主表 + 标题/正文/截止旁表 + 附件旁表 + 商机侧 ────────────────
export interface PublicInputBatch {
  rows: RowDataPacket[];
  attachmentMap: Map<number, Array<Record<string, unknown>>>;
  oppMap: Map<string, {
    title: string | null; industry: string | null; beneficiary: string | null;
  }>;
  /** 商机侧两组水位映射（updated_at 取输入 max 的依据，保证商机侧选行收敛） */
  oppWmByNotice: Map<string, number>;
  oppWmById: Map<number, number>;
  /** 品目骨架路径（notice_id → 含全部祖先的节点码串；宽表退役后服务表自持） */
  backboneMap: Map<string, { backbone: string }>;
}

export async function fetchPublicInputRows(pool: Pool, chunk: number[]): Promise<PublicInputBatch> {
  const [rows] = await pool.query(
    `SELECT n.id, n.notice_id, n.reference, n.url, n.title, n.description, n.published_date,            n.deadline_sec, n.country, n.notice_type, n.agency, n.agency_full, n.organization,
            n.contacts, n.contact_phone, n.contact_email, n.currency, n.estimated_value,
            n.documents, n.procurement_files, n.external_links, n.registration_level,
            n.entry_source, n.industry, n.beneficiary_countries, n.is_featured, n.converted_opp_id,
            n.rfq_status, n.visibility, n.budget_confidential,
            CASE
              WHEN EXISTS (
                SELECT 1 FROM bid_opportunities o
                 WHERE (o.id = n.converted_opp_id OR o.source_notice_id = n.notice_id)
                   AND (o.is_qualified = 1 OR o.status = 1 OR o.audit_status = 1)
              ) THEN 1
              ELSE 0
            END AS is_opportunity,
            n.update_time,
            t.title_clean, t.title_quality, t.updated_at AS title_updated_at,
            b.body_text, b.body_chars, b.content_level,
            d.deadline_state, d.deadline_type, d.deadline_timezone, d.timezone_source, d.effective_ts, d.confidence
       FROM bid_notices n
       LEFT JOIN notice_title t ON t.notice_pk=n.id
       LEFT JOIN notice_body b ON b.notice_pk=n.id
       LEFT JOIN notice_deadline d ON d.notice_pk=n.id
      WHERE n.id IN (${chunk.map(() => "?").join(",")})`,
    chunk,
  );
  const [sideRows] = await pool.query(
    `SELECT notice_pk, source_url, file_name, content_type, status
       FROM notice_attachment_text
      WHERE notice_pk IN (${chunk.map(() => "?").join(",")})
        AND status IN ('listed','parsed','unsupported')`,
    chunk,
  );
  const attachmentMap = new Map<number, Array<Record<string, unknown>>>();
  for (const a of sideRows as RowDataPacket[]) {
    const id = Number(a.notice_pk);
    if (!attachmentMap.has(id)) attachmentMap.set(id, []);
    attachmentMap.get(id)!.push({
      url: a.source_url,
      name: a.file_name,
      type: a.content_type,
      status: a.status,
    });
  }

  const noticeIds = (rows as RowDataPacket[]).map((r) => String(r.notice_id ?? "")).filter(Boolean);
  const convertedIds = [...new Set((rows as RowDataPacket[]).map((r) => Number(r.converted_opp_id)).filter((n) => Number.isFinite(n) && n > 0))];
  const oppWhere: string[] = [];
  const oppParams: unknown[] = [];
  if (noticeIds.length > 0) {
    oppWhere.push(`source_notice_id IN (${noticeIds.map(() => "?").join(",")})`);
    oppParams.push(...noticeIds);
  }
  if (convertedIds.length > 0) {
    oppWhere.push(`id IN (${convertedIds.map(() => "?").join(",")})`);
    oppParams.push(...convertedIds);
  }
  const oppRows = oppWhere.length > 0
    ? (await pool.query(
      `SELECT id, source_notice_id, title, description_cn, industry, beneficiary_countries,
              update_time
         FROM bid_opportunities
        WHERE ${oppWhere.join(" OR ")}
        ORDER BY id DESC`,
      oppParams,
    ))[0] as RowDataPacket[]
    : [];
  const oppMap = new Map<string, {
    title: string | null; industry: string | null; beneficiary: string | null;
  }>();
  const oppWmById = new Map<number, number>();
  const oppWmByNotice = new Map<string, number>();
  for (const o of oppRows) {
    const wm = toWatermark(o.update_time);
    const oppId = Number(o.id);
    if (Number.isFinite(oppId)) oppWmById.set(oppId, Math.max(oppWmById.get(oppId) ?? 0, wm));
    const key = String(o.source_notice_id ?? "");
    if (key) oppWmByNotice.set(key, Math.max(oppWmByNotice.get(key) ?? 0, wm));
    const entry = {
      title: String(o.title ?? "").trim() || null,
      // 商机表 industry 是运营/商机侧维护的 canonical 采购主题，比公告主表更可信（受影响 200+ 行）
      industry: normalizeIndustry(o.industry),
      beneficiary: String(o.beneficiary_countries ?? "").trim() || null,
    };
    // 商机既可能按 source_notice_id 关联，也可能只按 bid_notices.converted_opp_id 关联；
    // 两种键都进 map，构建行时才能取到覆盖字段。
    const keys = [key, String(oppId)].filter(Boolean);
    for (const k of keys) {
      const prev = oppMap.get(k);
      if (!prev) oppMap.set(k, entry);
      else oppMap.set(k, {
        title: prev.title || entry.title,
        industry: prev.industry || entry.industry,
        beneficiary: prev.beneficiary || entry.beneficiary,
      });
    }
  }
  // 品目骨架路径：直接用宽表构建器的同一装载入口（落点表 notice_attribution_nodes），
  // 不再从宽表读——切读源后服务表自持这一列。
  const backboneMap = await loadBackboneMap(
    pool,
    (rows as RowDataPacket[])
      .map((r) => ({ pk: Number(r.id), noticeId: String(r.notice_id ?? "") }))
      .filter((s) => s.pk > 0 && s.noticeId),
  );
  return { rows: rows as RowDataPacket[], attachmentMap, oppMap, oppWmByNotice, oppWmById, backboneMap };
}

/**
 * 单行构建：返回与 PUBLIC_COLS 严格同序的参数数组；不可准入/无编号行返回 null（不入表）。
 */
export function buildPublicRow(
  r: RowDataPacket,
  ctx: PublicBuildContext,
  maps: Pick<PublicInputBatch, "attachmentMap" | "oppMap" | "oppWmByNotice" | "oppWmById"> & {
    /** 可选：缺省视为「无品目归属」，宽表退役前的旧调用方（脚本/单测）无需构造 */
    backboneMap?: Map<string, { backbone: string }>;
  },
): unknown[] | null {
  const noticeId = String(r.notice_id ?? "").trim().slice(0, 100);
  if (!noticeId) return null; // 对外查找键必须非空：无编号行不进服务表（--changed 选行已同口径排除）
  // 准入红线（与 PUBLIC_ADMIT_SQL 同口径）：平台未发布/待审/驳回、定向可见的行不进对外表；
  // 稳定过期（超清退余量）同口径排除——SQL 谓词与 JS 镜像必须同改（2026-11-13 构建时摘除）
  const admitted = (String(r.entry_source ?? "crawl") !== "platform"
    || ["published", "closed"].includes(String(r.rfq_status ?? "")))
    && String(r.visibility ?? "public") === "public"
    && !isStablyExpired(r.deadline_sec);
  if (!admitted) return null;
  const opp = maps.oppMap.get(noticeId) ?? maps.oppMap.get(String(r.converted_opp_id ?? ""));
  const body = r.body_text ? String(r.body_text) : null;
  // 正文只显示公告原文；商机 description 不覆盖。统一解码实体、去标签、压空白。
  const desc = cleanContentText(body || String(r.description ?? ""));
  const rawTitle = String(r.title ?? "").trim();
  const norm = normalizeTitle(rawTitle, desc);
  // 标题以商机表为准；商机标题也必须经过同一套实体/标签/空白清洗。
  const oppTitle = opp?.title ? normalizeTitle(String(opp.title), desc).clean : "";
  const title = String(oppTitle || r.title_clean || norm.clean || rawTitle).trim();
  const contentLevel = body
    ? String(r.content_level ?? (len(body) >= 300 ? "substantive" : "thin"))
    : len(desc) < 41 ? "empty"
      : echo(desc, rawTitle) && len(desc) - len(rawTitle) < 20 ? "echo"
        : len(desc) >= 300 ? "substantive" : "thin";

  // 买家/国家/机构类型：唯一口径 notice-normalize/notice-core（原始名 → 不做别名 canonical 化）
  const core = normalizeBuyerCountry(
    { agency: r.agency, agencyFull: r.agency_full, organization: r.organization, country: r.country },
    ctx.countrySnap,
  );
  const buyerName = core.buyerName?.slice(0, 500) ?? null;
  const countryCode = core.countryCode;
  const countryCodes = core.countryCodes;
  // 实体匹配：国家维精确 → 全局唯一回退；歧义/未命中一律不猜（保持原始名并进候选队列）
  const buyerEntity = buyerName
    ? resolveBuyerEntity(ctx.buyerIndex, buyerName, countryCode)
    : null;
  const buyerId = buyerEntity?.buyerId ?? null;
  const buyerCanonical = buyerEntity?.canonical?.slice(0, 500) ?? buyerName;
  const buyerNameCn = buyerCanonical
    ? (buyerEntity?.nameZh?.slice(0, 500) ?? null)
    : null;
  // [2026-10-31 机构类型维度退役] buyer_group 停写；2026-11-17 服务表与宽表列已物理删除
  // 裸 "Contract"（Mercell 等聚合源）只给一个母类型，按标题/正文细分 DPS/资格系统/框架协议；
  // 其余源沿用唯一归一逻辑，避免把 CONTRACT_NOTICE 的通用值误判。
  const rawNoticeType = String(r.notice_type ?? "").trim();
  const noticeType = (rawNoticeType.toLowerCase() === "contract"
    ? classifyBareContractNotice(rawTitle, desc)
    : normalizeNoticeType(rawNoticeType)
  ).slice(0, 20) || null;
  const platform = platformOf(ctx, r.url, r.agency, r.organization);
  const amount = normalizeAmount(r.estimated_value, { currencyHint: r.currency, countryCode, description: desc });
  if (Number(r.budget_confidential ?? 0) === 1) {
    // 预算保密：行照进服务表，金额整体置空，防数值经归一化后被对外还原
    amount.amount = null; amount.min = null; amount.max = null;
    amount.currency = null;
  }
  // DECIMAL(20,2) 上限；源值畸形/超长时整体置空，不能截断成假金额。
  // 上界写作 1e18（DECIMAL 最大 1e18-0.01，≥1e18 即存不下）：1e18 在 double 里精确可表，
  // 而 999999999999999999.99 这个字面量本身就会丢精度（no-loss-of-precision）。
  const MAX_AMOUNT = 1e18;
  if (amount.amount != null && (!Number.isFinite(Number(amount.amount)) || Math.abs(Number(amount.amount)) >= MAX_AMOUNT)) {
    amount.amount = null;
  }
  // 没有金额就不保留孤立币种；金额为空时币种必须为空
  if (amount.amount == null) {
    amount.currency = null;
  }
  // 源库 currency=CNY 多为占位值；金额有值但币种缺失时，按平台默认币种兜底。
  if (amount.amount != null && !amount.currency) {
    const inferred = inferPlatformCurrency(platform?.name);
    if (inferred) {
      amount.currency = inferred;
    }
  }
  const contacts = normalizeContacts(r.contacts, {
    contactPhone: r.contact_phone, contactEmail: r.contact_email, description: desc, countryCode,
  });
  const rawAttachments = (maps.attachmentMap.get(Number(r.id)) ?? []).length > 0
    ? maps.attachmentMap.get(Number(r.id))!
    : normalizeDocumentRows(r.documents, r.procurement_files);
  // 去掉“Download all documents”这类聚合入口；它是入口，不是招标文件。
  const attachments = dedupeDocuments(rawAttachments.filter((d) => {
    const name = String((d as Record<string, unknown>).name ?? (d as Record<string, unknown>).title ?? "").trim();
    const url = String((d as Record<string, unknown>).url ?? "");
    return !/^download all documents$/i.test(name) && !/downloadalldocuments/i.test(url);
  }));
  const attachmentUrls = new Set(attachments.map((d) => String(d.url ?? "").toLowerCase()));
  // 外链只留“非文件页面”；文件型外链迁入附件并计数，避免同一资源两边都有。
  const externalLinks = [];
  for (const d of normalizeDocumentRows(r.external_links)) {
    const url = String(d.url ?? "").trim();
    if (!url || attachmentUrls.has(url.toLowerCase())) continue;
    if (isFileUrl(url)) {
      attachments.push(d);
      attachmentUrls.add(url.toLowerCase());
    } else {
      externalLinks.push(d);
    }
  }
  const dstate = String(r.deadline_state ?? (Number(r.deadline_sec) > 0 ? "known" : "unknown"));
  // 只有 known 的截止时间对外有效：placeholder（哨兵/占位日期，如 2125-12-31、2050 年）、
  // typo_suspect（年份笔误）、unknown 一律落 NULL。注意不能用 `effective_ts ?? deadline_sec`
  // 兜底——分类器判定不可信时 effective_ts 就是 NULL，回退会把占位日期又写回去。
  const deadlineTs = dstate === "known" ? toEpoch(r.effective_ts ?? r.deadline_sec) : null;
  // 时间字段（迁移 091）：时长与次要时间点没有抽取来源，构建期落 NULL —— 宁可空，不造假值。
  // deadline_sec 与 deadline_ts 同口径（仅 known 有值），保证「构建写入」与「历史回填」一致。
  const deliveryDaysRequired: number | null = null;
  const contractDurationDays: number | null = null;
  const timelineJson: string | null = null;
  const publishedTs = toEpoch(r.published_date);
  const registration = normRegistration(r.registration_level);
  // 中/英四列（title_cn / description_cn / title_en / description_en）归应用直写
  // （翻译作业 + 商机抽取），构建器不再从 notice_translations 读取：
  // 新行在此落 NULL，已存在的行由 ODKU 跳过（见 APP_OWNED_ON_REBUILD）。
  const titleCn: string | null = null;
  const contentZh: string | null = null;
  const titleEn: string | null = null;
  const descriptionEn: string | null = null;
  // 受援国按服务表原文归一：统一成标准国家名，去重，避免自由文本直接透出。
  // refs 含国家+区域（"国家, 区域" 合法形态两段都映射，如「莫桑比克, 西南印度洋」）；
  // 仅区域命中 → 区域名（与国家码 ZZ 口径一致）；两者皆无 → 原文回退（真缺表，巡检待补）。
  const beneficiaryRaw = String(r.beneficiary_countries ?? "").trim();
  const bRes = beneficiaryRaw ? resolveCountries(beneficiaryRaw, ctx.countrySnap) : null;
  const beneficiary = bRes && bRes.refs.length > 0
    ? [...new Set(bRes.refs.map((ref) => ref.zh || ref.canonical).filter(Boolean))].join(", ").slice(0, 500)
    : (beneficiaryRaw.slice(0, 500) || null);
  // 资格条件唯一口径：notice_requirement_items（旧三列已从服务表删除）

  // 分享卡摘要（中/英）：构建期生成，供 OG 卡片、分享文案、列表 teaser 共用；
  // 抽不出可用文本时落 NULL，读侧回退标题（share-summary.ts 同一函数）。
  const shareSummary = buildShareSummary({ description: desc, descriptionCn: contentZh });
  // 品目骨架路径：空串按 BB7 视为无归属，落 NULL（不写空串）
  const backbonePath = String(maps.backboneMap?.get(noticeId)?.backbone ?? "").trim() || null;

  return [
    r.id, noticeId, extractUrl(r.url), String(r.reference ?? "").slice(0, 255) || null,
    title.slice(0, 500), titleCn, desc, contentZh, contentLevel,
    normalizeIndustry(opp?.industry) ?? normalizeIndustry(r.industry),
    publishedTs, deadlineTs, dstate, r.deadline_type ?? null, r.deadline_timezone ?? null,
    String(r.timezone_source ?? "").trim().slice(0, 20) || null,
    countryCode, JSON.stringify(countryCodes), noticeType,
    platform?.name ?? null,
    buyerCanonical, buyerId, buyerNameCn,
    amount.amount, amount.currency,
    JSON.stringify(contacts.entries), JSON.stringify(attachments), JSON.stringify(externalLinks),
    registration, beneficiary,
    // 行水位 = 全部输入的 max（主表 + 商机 + 标题旁表），各侧选行分支才能收敛到「不再重选」。
    // 水位先过合法区间：主表 update_time 的 YYYYMMDDHHMMSS 脏值不能进对外 updated_at。
    Math.max(
      toWatermark(r.update_time),
      maps.oppWmByNotice.get(noticeId) ?? 0,
      Number(r.converted_opp_id) > 0 ? maps.oppWmById.get(Number(r.converted_opp_id)) ?? 0 : 0,
      toWatermark(r.title_updated_at),
    ) || Math.floor(Date.now() / 1000),
    Number(r.is_opportunity ?? 0) >= 1 ? 1 : 0,
    shareSummary.zh,
    shareSummary.en,
    titleEn,
    descriptionEn,
    backbonePath,
    deliveryDaysRequired,
    contractDurationDays,
    timelineJson,
  ];
}

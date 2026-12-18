/**
 * notice-sync 的纯 SQL / 列清单构件（无环境读取、无数据库连接，单测可安全 require）。
 *
 * 采集器把新主表 notice 及子表先写进内网 staging 库；本组构件只描述「搬运时哪些列归采集器」
 * 与「怎么拼幂等 SQL」。运行时在 notice-sync.cjs。
 *
 * 列所有权必须与 collector 的投影保持一致：
 *   src/data_collection/pipeline/projection.py :: to_notice_row  → 49 个可写列
 *   src/data_collection/sinks/mysql.py :: KEEP_ON_UPDATE / build_upsert
 *
 * 关键点：云端已有下游列（翻译 / 抽取 / 买家 / 行业 / 商机等）。搬运只准更新采集器拥有的
 * 33 列，不能把本地 staging 里 NULL 的下游列写回云端。`first_fetched_at` 也保留云端原值。
 */

"use strict";

/** to_notice_row() 返回的 49 个列（顺序与 collector 的 insert 列一致）。 */
const NOTICE_COLUMNS = Object.freeze([
  "source_notice_id",
  "buyer_reference",
  "source_url",
  "title_orig",
  "content_orig",
  "title_zh",
  "content_zh",
  "title_en",
  "content_en",
  "published_at",
  "published_precision",
  "timezone",
  "timezone_source",
  "deadline_at",
  "deadline_precision",
  "deadline_type",
  "deadline_timezone",
  "deadline_state",
  "withdrawn_at",
  "first_fetched_at",
  "last_fetched_at",
  "source_updated_at",
  "notice_kind",
  "lifecycle",
  "status_at",
  "platform_id",
  "country_code",
  "country_source",
  "country_codes",
  "buyer_id",
  "buyer_name_raw",
  "buyer_name_zh",
  "industry_code",
  "industry_locked",
  "language",
  "registration_level",
  "beneficiary_countries",
  "delivery_days_required",
  "contract_duration_days",
  "incoterm",
  "payment_terms",
  "amount_value",
  "amount_currency",
  "amount_type",
  "amount_state",
  "amount_source",
  "amount_raw",
  "contacts",
  "active_extract_id",
]);

/**
 * 只属于云端下游的列：collector 的 DOWNSTREAM_PROTECTED_COLUMNS 是其子集
 * （方向不变式见 scripts/gates/check-notice-column-ownership.mjs O2/O3——
 *  采集器保护集 ⊆ 门户保护集，门户允许有额外保护列）。
 * 其中有些不在上面的 49 列里（is_opportunity / opportunity_id / merged_into_notice_id），
 * 列在这里是为了明确口径。
 */
const DOWNSTREAM_PROTECTED_COLUMNS = Object.freeze([
  "title_zh",
  "title_en",
  "content_zh",
  "content_en",
  "buyer_id",
  "buyer_name_zh",
  "industry_code",
  "industry_locked",
  "incoterm",
  "payment_terms",
  "delivery_days_required",
  "contract_duration_days",
  "active_extract_id",
  "is_opportunity",
  "opportunity_id",
  // 跨平台去重主从指针（门户每日对账维护；staging 恒 NULL，搬运永不覆盖）
  "merged_into_notice_id",
]);

/**
 * build_upsert 时跳过的列：业务键 + 首次入库 + 下游列。
 * 注意：与 collector 一样，`platform_id` / `source_notice_id` 不做 ON DUPLICATE 更新，
 * 它们只用于唯一键定位；`first_fetched_at` 以云端首次入库时刻为准。
 */
const KEEP_ON_UPDATE = new Set([
  "source_notice_id",
  "platform_id",
  "first_fetched_at",
  ...DOWNSTREAM_PROTECTED_COLUMNS,
]);

/** 云端 notice 行上允许被 staging 覆盖的列（49 - KEEP = 33）。 */
const NOTICE_UPDATE_COLUMNS = Object.freeze(
  NOTICE_COLUMNS.filter((column) => !KEEP_ON_UPDATE.has(column)),
);

/**
 * 采集器负责的子表与其列（不含自增 id / notice_id，notice_id 在搬运时按云端 id 回填）。
 * `notice_item_code` 有下游 source=3/4 的行：只删除采集器拥有的 source=1 / 带置信度的 source=2，
 * 并用 INSERT IGNORE 写入，云端下游同码行保留。
 */
const CHILD_TABLES = Object.freeze([
  Object.freeze({
    table: "notice_doc",
    columns: Object.freeze([
      "seq",
      "kind",
      "name",
      "source_url",
      "object_key",
      "text_key",
      "text_status",
      "text_source",
      "mime",
      "size_bytes",
      "content_hash",
      "http_status",
      "fetched_at",
    ]),
    preserveDownstream: false,
  }),
  Object.freeze({
    table: "notice_time_point",
    columns: Object.freeze([
      "kind",
      "seq",
      "lot_no",
      "at",
      "timezone",
      "precision",
      "source",
      "label",
    ]),
    preserveDownstream: false,
  }),
  Object.freeze({
    table: "notice_lot",
    columns: Object.freeze([
      "lot_no",
      "lot_name",
      "amount_value",
      "amount_currency",
      "amount_raw",
    ]),
    preserveDownstream: false,
  }),
  Object.freeze({
    table: "notice_winner",
    columns: Object.freeze([
      "position",
      "winner_name",
      "entity_id",
      "entity_scheme",
      "country_code",
      "amount_value",
      "amount_currency",
      "source_field",
      "created_at",
    ]),
    preserveDownstream: false,
  }),
  Object.freeze({
    table: "notice_revision",
    columns: Object.freeze([
      "seq",
      "kind",
      "raw_text",
      "source_url",
      "applied_at",
      "changes",
      "content_hash",
    ]),
    preserveDownstream: false,
  }),
  Object.freeze({
    table: "notice_external_code",
    columns: Object.freeze([
      "code_system",
      "external_code",
      "ugt_code",
      "confidence",
      "mapping_version",
      "created_at",
    ]),
    preserveDownstream: false,
  }),
  Object.freeze({
    table: "notice_item_code",
    columns: Object.freeze(["code", "level", "source", "confidence"]),
    preserveDownstream: true,
  }),
]);

/** notice_item_code 中「采集器拥有」的行：与 collector replace_children 的删除条件同口径。 */
const COLLECTOR_ITEM_CODE_WHERE =
  "(source = 1 OR (source = 2 AND confidence IS NOT NULL))";

/** 瞬时错误（锁等待 / 死锁 / 隧道抖动）可以回滚后重试；其余直接抛。 */
const TRANSIENT_ERROR_CODES = new Set([
  "ER_LOCK_WAIT_TIMEOUT",
  "ER_LOCK_DEADLOCK",
  "PROTOCOL_CONNECTION_LOST",
  "ER_NET_READ_ERROR",
  "ER_NET_WRITE_ERROR",
  "ER_CLIENT_INTERACTION_TIMEOUT",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
  "ECONNREFUSED",
]);

function isTransientError(err) {
  const code = err && err.code ? String(err.code) : "";
  if (TRANSIENT_ERROR_CODES.has(code)) return true;
  const errno = Number(err && (err.errno ?? err.number));
  return errno === 1205 || errno === 1213 || errno === 2006 || errno === 2013;
}

/** 标识符只来自本文件的常量；仍然做一次校验，防止拼接 SQL 时被污染。 */
function quoteIdentifier(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(String(name))) {
    throw new Error(`非法 SQL 标识符: ${JSON.stringify(name)}`);
  }
  return `\`${name}\``;
}

/** 一行本地值 → 绑定参数（JSON 列 mysql2 可能给对象，统一序列化；Date/Buffer 不动）。 */
function toBindValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object" && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    return JSON.stringify(value);
  }
  return value;
}

function noticeInsertValues(row) {
  return NOTICE_COLUMNS.map((column) => toBindValue(row[column]));
}

/** 每一行占位符；批量 INSERT 用。 */
function placeholders(rows, columns) {
  const one = `(${columns.map(() => "?").join(", ")})`;
  return Array.from({ length: rows }, () => one).join(", ");
}

/** 主表 INSERT ... ON DUPLICATE KEY UPDATE（VALUES(col) 与 collector 的 SQL 同写法）。 */
function buildNoticeUpsertSql(rowCount) {
  const cols = NOTICE_COLUMNS.map(quoteIdentifier).join(", ");
  const update = NOTICE_UPDATE_COLUMNS.map(
    (column) => `${quoteIdentifier(column)} = VALUES(${quoteIdentifier(column)})`,
  ).join(", ");
  return (
    `INSERT INTO ${quoteIdentifier("notice")} (${cols}) ` +
    `VALUES ${placeholders(rowCount, NOTICE_COLUMNS)} ` +
    `ON DUPLICATE KEY UPDATE ${update}`
  );
}

/** 子表的批量插入（调用前已按 notice_id 删除旧行）。notice_item_code 使用 INSERT IGNORE。 */
function buildChildInsertSql(config, rowCount) {
  const allColumns = ["notice_id", ...config.columns];
  const cols = allColumns.map(quoteIdentifier).join(", ");
  const verb = config.preserveDownstream ? "INSERT IGNORE" : "INSERT";
  return (
    `${verb} INTO ${quoteIdentifier(config.table)} (${cols}) ` +
    `VALUES ${placeholders(rowCount, allColumns)}`
  );
}

/** 删除一个批次中云端 notice_id 对应的采集器子行。 */
function buildChildDeleteSql(config, cloudNoticeIds) {
  const table = quoteIdentifier(config.table);
  const ids = cloudNoticeIds.map(() => "?").join(", ");
  if (config.preserveDownstream) {
    return `DELETE FROM ${table} WHERE notice_id IN (${ids}) AND ${COLLECTOR_ITEM_CODE_WHERE}`;
  }
  return `DELETE FROM ${table} WHERE notice_id IN (${ids})`;
}

/** notice_id 映射：本地自增 id → 云端自增 id。 */
function remapChildRows(config, localRows, localToCloudId) {
  const out = [];
  for (const row of localRows) {
    const cloudId = localToCloudId.get(Number(row.notice_id));
    if (!cloudId) continue;
    out.push([
      cloudId,
      ...config.columns.map((column) => toBindValue(row[column])),
    ]);
  }
  return out;
}

/**
 * 判断一条候选（云端已有同唯一键的行）是否要写入。
 * 云端 last_fetched_at 不比本地旧 → 视为已同步（或云端更新），跳过；否则是本次要补的更新。
 * 候选是新行（existing 为空）→ 插入。
 */
function actionForLocalRow(localRow, existingRow) {
  if (!existingRow) return "insert";
  const localTs = Number(localRow.last_fetched_at) || 0;
  const cloudTs = Number(existingRow.last_fetched_at) || 0;
  return cloudTs >= localTs ? "skip" : "update";
}

/** 本地候选的键（自然唯一键，不依赖两边自增 id）。 */
function noticeKey(row) {
  return `${Number(row.platform_id)}|${String(row.source_notice_id)}`;
}

/** 候选查询的取数顺序：按 last_fetched_at, id 增量推进。 */
function isAfterCursor(row, cursor) {
  if (!cursor) return true;
  const ts = Number(row.last_fetched_at) || 0;
  const cursorTs = Number(cursor.lastFetchedAt) || 0;
  if (ts > cursorTs) return true;
  if (ts < cursorTs) return false;
  return Number(row.id) > Number(cursor.id);
}

module.exports = {
  NOTICE_COLUMNS,
  DOWNSTREAM_PROTECTED_COLUMNS,
  KEEP_ON_UPDATE,
  NOTICE_UPDATE_COLUMNS,
  CHILD_TABLES,
  COLLECTOR_ITEM_CODE_WHERE,
  TRANSIENT_ERROR_CODES,
  isTransientError,
  quoteIdentifier,
  toBindValue,
  noticeInsertValues,
  placeholders,
  buildNoticeUpsertSql,
  buildChildInsertSql,
  buildChildDeleteSql,
  remapChildRows,
  actionForLocalRow,
  noticeKey,
  isAfterCursor,
};

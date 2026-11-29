/**
 * 迁移 092 · 服务表补商业条款/抽取状态并按逻辑分组重排列序
 *
 * @module lib/db/migrations/092-notice-public-commercial-fields
 * @description 两件事一次做完（走「影子表 + RENAME」，与 090 同一套路）：
 *
 *              ① 补三列（各带明确消费方）：
 *                 - `incoterm`      贸易术语原文（bid_opportunities.incoterms 搬来；值是自由文本，
 *                                   实测样本「见标书文档（通常为 DAP 目的地交付）」，故 255 宽）
 *                 - `payment_terms` 付款方式原文（来源 bid_notices.payment_terms）
 *                 - `extract_status` 抽取状态（none/partial/done）；写入职责在抽取链路，
 *                                   构建器只负责 INSERT 默认值、ODKU 不覆盖
 *              ② 重排列序，把落单的字段归位（不再一股脑堆表尾）：
 *                 主键 → 原文 → 译文 → 采购方 → 类型/国家/平台 → 时间（含 091 的四列）
 *                 → 金额/商业条款 → 附件/联系 → 资格 → 骨架/商机 → 分享 → 状态/水位
 *
 *              实现：
 *              1. 先 ALTER ADD COLUMN 三列（INSTANT，秒级），让 SHOW CREATE TABLE 具备列定义；
 *              2. 新建 `notice_public_new`（目标列序 + 原索引），`INSERT … SELECT` 全量拷贝；
 *                 生成列 `has_attachments`（VIRTUAL）不能出现在 INSERT 列表；
 *              3. 校验行数一致后原子 RENAME，旧表保留为 `notice_public_bak_<ts>`（不自动删）。
 *
 *              幂等：列序已达目标时直接跳过；列已存在时跳过 ADD。
 *              代价：64.9 万行整表拷贝，经隧道执行预计数分钟（090 同量级已跑通）。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import type { Migration } from "./runner";

/** 目标列序（逻辑分组；索引行从原 DDL 原样保留） */
const TARGET_ORDER = [
  // 主键 / 编号
  "notice_pk", "notice_id", "source_url", "reference",
  // 原文
  "title", "description", "content_level", "industry",
  // 译文
  "title_cn", "description_cn", "title_en", "description_en",
  // 采购方
  "buyer_id", "buyer_name", "buyer_name_cn",
  // 类型 / 国家 / 平台
  "notice_type_code", "country_code", "country_codes", "platform_name",
  // 时间（091 的四列归位到时间区）
  "published_ts", "deadline_ts", "deadline_sec",
  "deadline_state", "deadline_type", "deadline_timezone", "timezone_source",
  "delivery_days_required", "contract_duration_days", "timeline",
  // 金额 / 商业条款（incoterm、payment_terms 紧跟币种）
  "estimated_value", "currency_code", "incoterm", "payment_terms",
  // 附件 / 联系
  "attachments", "has_attachments", "contacts", "external_links",
  // 资格
  "registration_level", "beneficiary_countries",
  "supplier_conditions", "eligibility", "technical_hurdles",
  // 骨架 / 商机
  "backbone_path", "is_opportunity",
  // 分享摘要
  "share_summary", "share_summary_en",
  // 状态 / 刷新水位
  "extract_status", "updated_at",
] as const;

/** 生成列：建表保留、拷贝排除 */
const GENERATED = new Set(["has_attachments"]);

const TABLE = "notice_public";
const NEXT = "notice_public" + "_new";

const clean = (s: string) => s.replace(/\r/g, "").replace(/,\s*$/, "").trimEnd();

/** 新增列定义（列名 → 列定义） */
const NEW_COLUMNS: Array<[string, string]> = [
  [
    "incoterm",
    "VARCHAR(255) NULL COMMENT '贸易术语原文（商机表 incoterms 搬来；可能是「见标书文档」等自由文本）'",
  ],
  ["payment_terms", "VARCHAR(255) NULL COMMENT '付款方式原文（来源 bid_notices.payment_terms）'"],
  [
    "extract_status",
    "VARCHAR(20) NOT NULL DEFAULT 'none' COMMENT 'none/partial/done —— 抽取状态；写入职责在抽取链路，构建器不覆盖'",
  ],
];

export const migration: Migration = {
  version: 92,
  name: "notice_public_reorder_commercial_fields",
  async up(dbPool: Pool): Promise<void> {
    // ① 先补齐三列（INSTANT），后续 SHOW CREATE TABLE 才有定义可取
    const [colRows] = await dbPool.query<RowDataPacket[]>(
      `SELECT column_name AS c FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = ?`,
      [TABLE],
    );
    const have = new Set(colRows.map((r) => String(r.c)));
    for (const [name, def] of NEW_COLUMNS) {
      if (!have.has(name)) {
        await dbPool.query(`ALTER TABLE ${TABLE} ADD COLUMN \`${name}\` ${def}`);
      }
    }

    // ② 列序已达标则跳过
    const [current] = await dbPool.query<RowDataPacket[]>(
      `SELECT column_name AS c FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = ?
        ORDER BY ordinal_position`,
      [TABLE],
    );
    const names = current.map((r) => String(r.c));
    if (names.length === TARGET_ORDER.length && names.every((n, i) => n === TARGET_ORDER[i])) return;

    // ③ 影子表：按目标列序重建，索引行原样保留
    const [createRows] = await dbPool.query<RowDataPacket[]>(`SHOW CREATE TABLE ${TABLE}`);
    const ddl = String(createRows[0]?.["Create Table"] ?? "");
    if (!ddl) throw new Error(`${TABLE} 不存在，无法整理列序`);
    const lines = ddl.split("\n").map(clean);
    const colLine = (name: string) => {
      const line = lines.find((l) => l.trim().startsWith("`" + name + "`"));
      if (!line) throw new Error(`缺列 ${name}，DDL 形制不符`);
      return line;
    };
    const others = lines.filter((l) => /^(PRIMARY KEY|UNIQUE KEY|KEY |CONSTRAINT|FULLTEXT)/.test(l.trim()));
    const tail = lines.find((l) => l.trim().startsWith(")")) ?? ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    const newDdl = [
      `CREATE TABLE \`${NEXT}\` (`,
      [...TARGET_ORDER.map(colLine), ...others].join(",\n"),
      tail,
    ].join("\n");

    await dbPool.query(`DROP TABLE IF EXISTS ${NEXT}`);
    await dbPool.query(newDdl);

    const copyCols = TARGET_ORDER.filter((c) => !GENERATED.has(c)).map((c) => "`" + c + "`").join(",");
    const [counts] = await dbPool.query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM ${TABLE}) AS old_n,
              (SELECT COUNT(*) FROM ${NEXT}) AS new_n`,
    );
    await dbPool.query(`INSERT INTO ${NEXT} (${copyCols}) SELECT ${copyCols} FROM ${TABLE}`);
    const [after] = await dbPool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${NEXT}`);
    const oldN = Number(counts[0]?.old_n ?? 0);
    const newN = Number(after[0]?.n ?? 0);
    if (oldN !== newN) {
      await dbPool.query(`DROP TABLE ${NEXT}`).catch(() => {});
      throw new Error(`列序重建行数不一致：old=${oldN} new=${newN}（已回滚）`);
    }

    // ④ 原子换名，旧表留备份（不自动删，便于核对/回滚）
    const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const bak = `${TABLE}_bak_${ts}`;
    await dbPool.query(`RENAME TABLE ${TABLE} TO ${bak}, ${NEXT} TO ${TABLE}`);
  },
};

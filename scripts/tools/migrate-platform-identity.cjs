/**
 * 平台身份迁移：采集通道 → 门户 platform.code 统一口径
 *
 * 目标：
 *   1) 补齐当前源库存在、门户 platform 表没有的 4 个平台；
 *   2) 登记 9 个缺失的“旧通道 → 平台”映射（迁移期兼容，后续逐步删除这张表）；
 *   3) 给内网 crm_bid_notices 与云端 bid_notices 增加 platform_code 列，并回填存量。
 *
 * 幂等：可重复执行。源库/云库口令沿用 supply-os/.env 与 daily-sync 默认值。
 * 用法：node scripts/tools/migrate-platform-identity.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const mysql = require("mysql2/promise");

for (const line of fs.readFileSync(path.resolve(__dirname, "../../.env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}

const CLOUD = {
  host: process.env.DB_HOST ?? "127.0.0.1",
  port: Number(process.env.DB_PORT_JOBS ?? process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME ?? "crm",
};
const SOURCE = {
  host: process.env.SYNC_SOURCE_HOST ?? "192.168.1.14",
  port: Number(process.env.SYNC_SOURCE_PORT ?? 3306),
  user: process.env.SYNC_SOURCE_USER ?? "root",
  password: process.env.SYNC_SOURCE_PASSWORD ?? "123456",
  database: process.env.SYNC_SOURCE_DATABASE ?? process.env.DB_NAME ?? "crm",
};
const SOURCE_TABLE = `${process.env.SYNC_SOURCE_TABLE_PREFIX ?? ""}bid_notices`;
// 注意：给两张千万级/GB 级且带 FULLTEXT 索引的 bid_notices 加列，MySQL 只能走 COPY，
// 会长时间持有 metadata lock、阻塞采集写入（实测 17 分钟仍未完成）。DDL 必须放在维护窗口，
// 并先停采集/daily-sync；默认只做安全的平台/通道登记，加 --apply-schema 才做 DDL+回填。
const APPLY_SCHEMA = process.argv.includes("--apply-schema");

const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);

const NEW_PLATFORMS = [
  {
    code: "sicoes_bo", short_name: "SICOES Bolivia", name_zh: "玻利维亚 SICOES 采购门户",
    name_cn: "玻利维亚 SICOES", country_code: "BO", base_url: "https://www.sicoes.gob.bo",
  },
  {
    code: "jamaica_gojep", short_name: "GOJEP Jamaica", name_zh: "牙买加 GOJEP 电子采购平台",
    name_cn: "牙买加 GOJEP", country_code: "JM", base_url: "https://www.gojep.gov.jm",
  },
  {
    code: "compras_rs", short_name: "Compras RS", name_zh: "巴西南大河州采购门户",
    name_cn: "巴西南大河州 Compras RS", country_code: "BR", base_url: "https://www.compras.rs.gov.br",
  },
  {
    code: "ypo_uk", short_name: "YPO UK", name_zh: "YPO UK 采购通告",
    name_cn: "YPO UK", country_code: "GB", base_url: "https://www.find-tender.service.gov.uk",
  },
];

/** 源通道 → 平台 code（已存在的平台按 code 查 id；新平台在下面插入后也会查到）。 */
const CHANNEL_TO_CODE = [
  ["petronect_br", "petronect"],
  ["COMPRASPUBLICAS", "compraspublicas_ao"],
  ["EPROKURIMI", "kosovo_e_prokurimi"],
  ["MONAQASAT", "monaqasat_mof_gov_qa"],
  ["MARCHESPUBLICS", "marchespublics_bj"],
  ["sicoes_bo", "sicoes_bo"],
  ["JAMAICA_GOJEP", "jamaica_gojep"],
  ["COMPRAS_RS", "compras_rs"],
  ["ypo_uk", "ypo_uk"],
];

async function tableColumns(conn, table) {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [table],
  );
  return new Set(rows.map((r) => r.c));
}

async function ensurePlatformCodeColumn(conn, table, label) {
  const cols = await tableColumns(conn, table);
  if (cols.has("platform_code")) {
    log(`${label}.${table}.platform_code 已存在`);
    return;
  }
  await conn.query(
    `ALTER TABLE \`${table}\` ADD COLUMN \`platform_code\` VARCHAR(32) NULL
       COMMENT '平台编码（= 门户 platform.code）；采集器直接写，旧 source_channel 仅作迁移回退'`,
  );
  log(`${label}.${table} + platform_code`);
}

async function main() {
  const cloud = await mysql.createConnection(CLOUD);
  const src = await mysql.createConnection({ ...SOURCE, connectTimeout: 15000 });
  try {
    const now = Math.floor(Date.now() / 1000);

    // 1) 补齐 4 个缺失平台（enabled=1 让门户能用；adapter_status=1 避免未接采集器的平台
    //    出现在后台“可抽取平台”下拉里，等采集器接入后再提升到 2）。
    for (const p of NEW_PLATFORMS) {
      await cloud.query(
        `INSERT INTO platform
           (code, short_name, name_zh, name_cn, country_code, base_url, enabled, adapter_status, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           short_name = VALUES(short_name), name_zh = VALUES(name_zh), name_cn = VALUES(name_cn),
           country_code = VALUES(country_code), base_url = VALUES(base_url), updated_at = VALUES(updated_at)`,
        [p.code, p.short_name, p.name_zh, p.name_cn, p.country_code, p.base_url,
          "2026-12-15 平台身份迁移：源库存在公告、门户补登记；采集器 platform_code 待接入", now, now],
      );
    }
    const [platformRows] = await cloud.query(
      `SELECT id, code, short_name, name_zh, aliases FROM platform`,
    );
    const codeToId = new Map(platformRows.map((r) => [String(r.code).toLowerCase(), Number(r.id)]));

    // 2) 补齐通道映射（注意 MARCHESPUBLICLICS 为历史错拼，一并登记；新表以 channel 为主键）
    const channelMap = CHANNEL_TO_CODE.map(([ch, code]) => {
      const id = codeToId.get(code.toLowerCase());
      if (!id) throw new Error(`平台 code 不存在: ${code}`);
      return [ch, id];
    });
    await cloud.query(
      `INSERT INTO notice_channel_platform (channel, platform_id) VALUES ?
       ON DUPLICATE KEY UPDATE platform_id = VALUES(platform_id)`,
      [channelMap],
    );
    log("channel mapping 已补", channelMap.length, "条");
    for (const [ch, code] of CHANNEL_TO_CODE) log(`  ${ch} → ${code} (${codeToId.get(code.toLowerCase())})`);

    if (!APPLY_SCHEMA) {
      log("仅完成平台/通道映射登记。platform_code 列需要对大表执行 COPY DDL，");
      log("请在维护窗口（先停采集与 daily-sync）加 --apply-schema 再执行；本次退出。");
      return;
    }

    // 3) 两库新增 platform_code 列
    await ensurePlatformCodeColumn(src, SOURCE_TABLE, "source");
    await ensurePlatformCodeColumn(cloud, "bid_notices", "cloud");

    // 4) 源库回填：按 source_channel 唯一索引批量走，避免一条大 UPDATE 长时间锁表
    const [srcChannels] = await src.query(
      `SELECT source_channel ch, COUNT(*) n FROM \`${SOURCE_TABLE}\`
        WHERE source_channel IS NOT NULL AND source_channel <> ''
        GROUP BY source_channel`,
    );
    const resolved = new Map();
    const unresolved = [];
    const codeByUpper = new Map();
    for (const r of platformRows) {
      const code = String(r.code);
      for (const v of [r.code, r.short_name, r.name_zh, ...String(r.aliases ?? "").split(/\r?\n/)]) {
        const k = String(v ?? "").trim().toUpperCase();
        if (k) codeByUpper.set(k, code);
      }
    }
    const currentMapping = (await cloud.query(
      `SELECT cp.channel, p.code FROM notice_channel_platform cp JOIN platform p ON p.id = cp.platform_id`,
    ))[0];
    for (const r of currentMapping) codeByUpper.set(String(r.channel).trim().toUpperCase(), String(r.code));
    for (const r of srcChannels) {
      const ch = String(r.ch);
      const code = codeByUpper.get(ch.trim().toUpperCase());
      if (!code) unresolved.push(ch);
      else resolved.set(ch, code);
    }
    if (unresolved.length) {
      throw new Error(`源库仍有 ${unresolved.length} 个通道无法解析: ${unresolved.join(", ")}`);
    }
    log("源库通道全部可解析", srcChannels.length, "个");
    await src.query(`DROP TABLE IF EXISTS tmp_channel_platform_code`);
    await src.query(
      `CREATE TEMPORARY TABLE tmp_channel_platform_code (
         channel VARCHAR(100) NOT NULL PRIMARY KEY, platform_code VARCHAR(32) NOT NULL
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    );
    await src.query(
      `INSERT INTO tmp_channel_platform_code (channel, platform_code) VALUES ?`,
      [[...resolved.entries()]],
    );
    const [[range]] = await src.query(`SELECT MIN(id) mn, MAX(id) mx FROM \`${SOURCE_TABLE}\``);
    const STEP = 150000;
    const t0 = Date.now();
    let updated = 0;
    for (let from = Number(range.mn); from <= Number(range.mx); from += STEP) {
      const to = from + STEP - 1;
      const [r] = await src.query(
        `UPDATE \`${SOURCE_TABLE}\` b
           JOIN tmp_channel_platform_code m ON m.channel = b.source_channel
            SET b.platform_code = m.platform_code
          WHERE b.id BETWEEN ? AND ?
            AND (b.platform_code IS NULL OR b.platform_code <> m.platform_code)`,
        [from, to],
      );
      updated += Number(r.affectedRows ?? 0);
      if (from % (STEP * 5) === Number(range.mn) % (STEP * 5)) {
        log(`source platform_code 进度 id=${to} updated=${updated}`);
      }
    }
    log("source platform_code 回填完成", updated, "行，耗时", ((Date.now() - t0) / 1000).toFixed(1) + "s");
    await src.query(`DROP TABLE IF EXISTS tmp_channel_platform_code`);

    // 5) 云库回填：先用云库自身的 notice_source_channel 映射覆盖大部分；
    //    剩余（主要是没进入 notice_source_channel 的行）再从源库按 id 拉 platform_code。
    const t1 = Date.now();
    const [r1] = await cloud.query(
      `UPDATE bid_notices b
         JOIN notice_source_channel sc ON sc.notice_id = b.notice_id
         JOIN notice_channel_platform m ON m.channel = sc.source_channel
         JOIN platform p ON p.id = m.platform_id
          SET b.platform_code = p.code
        WHERE b.platform_code IS NULL OR b.platform_code <> p.code`,
    );
    log("cloud platform_code 先回填", Number(r1.affectedRows ?? 0), "行，耗时", ((Date.now() - t1) / 1000).toFixed(1) + "s");

    const [missingCloud] = await cloud.query(
      `SELECT id FROM bid_notices WHERE platform_code IS NULL OR platform_code = ''`,
    );
    log("cloud 仍缺 platform_code 行数", missingCloud.length, "，执行源库补齐");
    if (missingCloud.length > 0) {
      await cloud.query(
        `CREATE TEMPORARY TABLE tmp_platform_code_fill (
           id BIGINT UNSIGNED NOT NULL PRIMARY KEY, platform_code VARCHAR(32) NOT NULL
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
      );
      let filled = 0;
      for (let i = 0; i < missingCloud.length; i += 1000) {
        const ids = missingCloud.slice(i, i + 1000).map((r) => Number(r.id));
        const [rows] = await src.query(
          `SELECT id, platform_code FROM \`${SOURCE_TABLE}\`
            WHERE id IN (?) AND platform_code IS NOT NULL AND platform_code <> ''`,
          [ids],
        );
        if (rows.length) {
          await cloud.query(
            `INSERT INTO tmp_platform_code_fill (id, platform_code) VALUES ?
             ON DUPLICATE KEY UPDATE platform_code = VALUES(platform_code)`,
            [rows.map((r) => [Number(r.id), r.platform_code])],
          );
          filled += rows.length;
        }
      }
      if (filled > 0) {
        const [r2] = await cloud.query(
          `UPDATE bid_notices b JOIN tmp_platform_code_fill t ON t.id = b.id
              SET b.platform_code = t.platform_code
            WHERE b.platform_code IS NULL OR b.platform_code <> t.platform_code`,
        );
        log("cloud 源库补齐后写入", Number(r2.affectedRows ?? 0), "行");
      }
      await cloud.query(`DROP TEMPORARY TABLE IF EXISTS tmp_platform_code_fill`);
    }

    // 6) 核对结果
    const [[sc1]] = await src.query(
      `SELECT COUNT(*) n FROM \`${SOURCE_TABLE}\` WHERE platform_code IS NULL OR platform_code = ''`,
    );
    const [[sc2]] = await cloud.query(
      `SELECT COUNT(*) n FROM bid_notices WHERE platform_code IS NULL OR platform_code = ''`,
    );
    const [[srcMiss]] = await src.query(
      `SELECT COUNT(*) n FROM \`${SOURCE_TABLE}\`
        WHERE (platform_code IS NULL OR platform_code = '') AND source_channel IS NOT NULL AND source_channel <> ''`,
    );
    const [[srcTotal]] = await src.query(`SELECT COUNT(*) n FROM \`${SOURCE_TABLE}\``);
    const [[cloudTotal]] = await cloud.query(`SELECT COUNT(*) n FROM bid_notices`);
    log("核对：source", JSON.stringify({ total: srcTotal.n, nullCode: sc1.n, channelStillNull: srcMiss.n }));
    log("核对：cloud", JSON.stringify({ total: cloudTotal.n, nullCode: sc2.n }));
    log("迁移完成");
  } finally {
    await src.end().catch(() => {});
    await cloud.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error("[migrate-platform-identity] 失败:", err.message);
  process.exit(1);
});

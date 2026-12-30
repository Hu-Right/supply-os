import "server-only";
import mysql from "mysql2/promise";

type GlobalWithPortalPool = typeof globalThis & { __partnerPortalPool?: mysql.Pool };

/**
 * 真实云数据库连接（MySQL，crm 库）。
 * 连接参数来自 .env.local / 环境变量：DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME。
 *
 * 门户账号/会话/板块等新表由 db/mysql/001_init.sql 创建；
 * channel_partners 与 users 是既有业务表，只读。
 */
export function getPool(): mysql.Pool {
  const g = globalThis as GlobalWithPortalPool;
  if (!g.__partnerPortalPool) {
    if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
      throw new Error("缺少 DB_HOST / DB_USER / DB_NAME 等数据库环境变量");
    }
    g.__partnerPortalPool = mysql.createPool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      charset: "utf8mb4",
      waitForConnections: true,
      connectionLimit: Number(process.env.DB_POOL_LIMIT || 5),
      queueLimit: 0,
      // 日期统一按字符串取回，避免时区转换把 DATE 变成前一天
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: false,
    });
  }
  return g.__partnerPortalPool;
}

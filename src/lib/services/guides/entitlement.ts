/**
 * 投标指南 · 购买判定
 *
 * @description 指南走统一订单表单篇买断，**订单本身就是权益**——不再另建授权表：
 *              paid 即已购，refunded 自动失效，退款、对账、发票全部复用订单链路。
 */

import "server-only";
import type { Pool } from "mysql2/promise";
import { getPool } from "@/lib/db/pool";
import { PRODUCT_KIND } from "@/shared/constants/product-kind";

/** 用户是否已购买该指南（含"0 元单"：免费指南不查库，由调用方短路） */
export async function hasPaidGuide(userId: number, guideId: number, pool?: Pool): Promise<boolean> {
  if (!Number.isInteger(userId) || userId <= 0) return false;
  try {
    const [rows] = await (pool ?? getPool()).query<import("mysql2/promise").RowDataPacket[]>(
      `SELECT 1 FROM orders
        WHERE user_id = ? AND product_kind = ? AND product_code = ? AND status = 'paid'
        LIMIT 1`,
      [userId, PRODUCT_KIND.GUIDE, String(guideId)],
    );
    return rows.length > 0;
  } catch (err) {
    // 查不到就按未购处理（fail-closed：宁可让已购用户重试，也不白送付费文件）
    console.error("[guides] 购买判定失败，按未购处理:", (err as Error).message);
    return false;
  }
}

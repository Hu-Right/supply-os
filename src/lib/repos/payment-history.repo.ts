/**
 * 支付历史查询数据访问层
 * Payment History Repository
 *
 * @module repos/payment-history.repo
 * @description ARCH-P4b（2026-09-01）：从 payments.repo.ts 拆出的查询视图聚合。
 *              订单侧读统一表 orders；解锁侧 notice_access_grants LEFT JOIN 公告摘要，
 *              供「我的记录」面板（订单历史 + 解锁历史）使用。
 *
 *              与 PaymentsRepo（订单 CRUD + 履约事务）职责分离：
 *              PaymentsRepo 负责写，PaymentHistoryRepo 负责读。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { noticeTypeCodeFromNumbers } from "@/shared/utils/notice-v2";

/**
 * 订单历史查询行（订单 LEFT JOIN 公告，供列表映射）。
 * 列口径以云库为准：bid_notices 无 source_channel/urgency（见 ADR-0012），
 * 查询不得引用内网库独有的列，否则线上 500。
 */
/**
 * 订单历史行（统一表 `orders` 的原样投影）。
 *
 * 2026-11-12 起四种业务订单同表，历史列表不再需要四路查询 + 内存归并：
 * `product_kind` 直接给出业务类型，`product_code` 由调用方按需还原成旧码形。
 */
export interface UnifiedOrderHistoryRow {
  order_no: string;
  user_id: number;
  product_kind: string;
  product_code: string;
  product_name: string;
  amount: string;
  currency: string;
  status: string;
  provider: string;
  provider_trade_no: string | null;
  paid_at: Date | null;
  created_at: Date;
  updated_at: Date | null;
  expires_at: Date | null;
}

/** 查看历史查询行（浏览流水 LEFT JOIN 公告 [+ 译文]，供列表映射与后台补翻）
 *  2026-11-27 数据源从 notice_access_grants（解锁存根，已随次数体系退役）换成
 *  user_notice_views 浏览流水：grant_type/price 为存根时代遗留字段，新源不再产出，
 *  保留可选键仅为兼容既有视图映射（toAccessRecordView 以 ?? 兜底）。 */
export interface AccessHistoryRow {
  user_id: number;
  notice_id: number | null;
  grant_type?: string;
  price?: number;
  granted_at: Date;
  external_notice_id: string | null;
  reference: string | null;
  title: string | null;
  title_i18n?: string | null;
  title_cn?: string | null;
  notice_type: string | null;
  agency: string | null;
  agency_full: string | null;
  country: string | null;
  deadline: string | null;
  deadline_ts: number | null;
  url: string | null;
  industry: string | null;
  description?: string | null;
}

export class PaymentHistoryRepo {
  constructor(private pool: Pool) {}

  /** 订单历史总数（可选状态过滤；四种业务同表，无需再相加） */
  async countOrders(userId: number, status: string): Promise<number> {
    const params: unknown[] = [userId];
    let where = "WHERE user_id = ?";
    if (status) {
      where += " AND status = ?";
      params.push(status);
    }
    const [rows] = await this.pool.query(
      `SELECT COUNT(*) AS total FROM orders ${where}`,
      params,
    );
    return Number((rows as RowDataPacket[])[0]?.total || 0);
  }

  /**
   * 订单历史分页（统一表直接分页）。
   *
   * 原实现是「四表各拉全量 → 内存合并排序 → slice」，会员侧还固定拉 9999 行；
   * 合一表后这里就是一次带 LIMIT/OFFSET 的查询，`created_at + id` 双键保证翻页稳定。
   *
   * 顺带删掉原来的 `LEFT JOIN bid_notices`：它取回来的 9 个公告列在归一映射里
   * 全被丢弃（`normalizeOrder` 只读订单自身字段），从未上网。要展示公告摘要应另开
   * 接口，而不是在每个订单行上挂一份无人消费的联表结果。
   */
  async listOrders(userId: number, status: string, limit: number, offset: number): Promise<UnifiedOrderHistoryRow[]> {
    const params: unknown[] = [userId];
    let where = "WHERE user_id = ?";
    if (status) {
      where += " AND status = ?";
      params.push(status);
    }
    params.push(limit, offset);
    const [rows] = await this.pool.query(
      `SELECT order_no, user_id, product_kind, product_code, product_name, amount, currency, status, provider,
              provider_trade_no, paid_at, created_at, updated_at, expires_at
         FROM orders ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      params,
    );
    return rows as UnifiedOrderHistoryRow[];
  }

  /** 查看历史总数（按公告去重） */
  async countAccessRecords(userId: number): Promise<number> {
    const [rows] = await this.pool.query(
      `SELECT COUNT(DISTINCT u.notice_id) AS total
       FROM user_notice_views u
       WHERE u.user_id = ? AND u.notice_id IS NOT NULL`,
      [userId],
    );
    return Number((rows as RowDataPacket[])[0]?.total || 0);
  }

  /**
   * 查看历史分页（每公告取最近一次浏览，LEFT JOIN 新主表 notice）。
   *
   * 2026-12-03 切新主表：`user_notice_views.notice_id` 已按 notice_id_map 换算成 notice.id。
   * 字段口径随之变化：国家取 ISO2 对应的英文规范名、截止取格式化时间、行业取行业码；
   * 视图层字段名保持不变，账单页组件无需改动。
   * withTranslation 非空时回传中文标题（下游「补翻」入口用），否则置 null 展示原文。
   */
  async listAccessRecords(
    userId: number,
    limit: number,
    offset: number,
    withTranslation: { lang: string } | null,
  ): Promise<AccessHistoryRow[]> {
    const [rows] = await this.pool.query(
      `SELECT
         u.user_id, u.notice_id, u.viewed_at AS granted_at,
         nt.source_notice_id AS external_notice_id, nt.buyer_reference AS reference, nt.title_orig AS title,
         nt.notice_kind, nt.procurement_type, nt.procurement_category,
         nt.buyer_name_zh AS agency, nt.buyer_name_raw AS agency_full,
         (SELECT MIN(ca.canonical) FROM country_aliases ca WHERE ca.country_code = nt.country_code) AS country,
         DATE_FORMAT(FROM_UNIXTIME(NULLIF(nt.deadline_at, 0)), '%Y-%m-%d %H:%i') AS deadline,
         nt.deadline_at AS deadline_ts,
         nt.source_url AS url, nt.industry_code AS industry,
         LEFT(nt.content_orig, 300) AS description,
         nt.title_zh AS title_i18n, nt.title_zh AS title_cn
       FROM (
         SELECT user_id, notice_id, viewed_at,
                ROW_NUMBER() OVER (PARTITION BY notice_id ORDER BY viewed_at DESC, id DESC) AS rn
         FROM user_notice_views
         WHERE user_id = ? AND notice_id IS NOT NULL
       ) u
       LEFT JOIN notice nt ON nt.id = u.notice_id
       WHERE u.rn = 1
       ORDER BY u.viewed_at DESC
       LIMIT ? OFFSET ?`,
      [userId, limit, offset],
    );
    return (rows as RowDataPacket[]).map((r) => ({
      ...r,
      notice_type: noticeTypeCodeFromNumbers(
        Number(r.notice_kind),
        Number(r.procurement_type),
        Number(r.procurement_category),
      ),
      title_i18n: withTranslation ? r.title_i18n : null,
      title_cn: withTranslation ? r.title_cn : null,
    })) as unknown as AccessHistoryRow[];
  }

}



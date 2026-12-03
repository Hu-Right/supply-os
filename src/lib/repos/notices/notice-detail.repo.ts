/**
 * 公告详情数据访问层（新主表 notice）
 *
 * @module server/repos/notices/notice-detail.repo
 * @description 只读 notice；旧 notice_public / bid_notices 的详情、预览、分享卡、
 *              SEO 投影方法均已随对应链路退役删除。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

export class NoticeDetailRepo {
  constructor(private pool: Pool) {}

  /** 按 id 查公告存在性（新主表 notice；反馈/意向入口先验存在） */
  async findById(noticeId: number): Promise<RowDataPacket | null> {
    const [rows] = await this.pool.query(
      "SELECT id FROM notice WHERE id = ? LIMIT 1",
      [noticeId],
    );
    return (rows as RowDataPacket[])[0] ?? null;
  }

  /** 同国家相关公告（SEO 详情页内链）——新主表 notice */
  async findRelatedByCountry(
    noticeId: number,
    countryCode: string,
    limit = 6,
  ): Promise<RowDataPacket[]> {
    const safeLimit = Math.min(Math.max(Number(limit) || 6, 1), 12);
    const [rows] = await this.pool.query(
      `SELECT p.id AS id, p.title_orig AS title, p.title_zh AS title_cn,
              p.deadline_at AS deadline_ts
         FROM notice p
        WHERE p.country_code = ?
          AND p.id <> ?
          AND p.lifecycle = 1
          AND (p.deadline_at IS NULL OR p.deadline_at = 0 OR p.deadline_at >= UNIX_TIMESTAMP())
        ORDER BY (p.deadline_at IS NULL OR p.deadline_at = 0) ASC, p.deadline_at ASC
        LIMIT ${safeLimit}`,
      [countryCode, noticeId],
    );
    return rows as RowDataPacket[];
  }

  /** 同买家相关公告（SEO 详情页内链）——新主表 notice */
  async findRelatedByBuyer(
    noticeId: number,
    buyerId: number,
    limit = 6,
  ): Promise<RowDataPacket[]> {
    const safeLimit = Math.min(Math.max(Number(limit) || 6, 1), 12);
    const [rows] = await this.pool.query(
      `SELECT p.id AS id, p.title_orig AS title, p.title_zh AS title_cn,
              p.deadline_at AS deadline_ts
         FROM notice p
        WHERE p.buyer_id = ?
          AND p.id <> ?
          AND p.lifecycle = 1
          AND p.title_orig <> ''
          AND (p.deadline_at IS NULL OR p.deadline_at = 0 OR p.deadline_at >= UNIX_TIMESTAMP())
        ORDER BY p.published_at DESC, p.id DESC
        LIMIT ${safeLimit}`,
      [buyerId, noticeId],
    );
    return rows as RowDataPacket[];
  }

  /** 翻译决策所需元信息（新主表 notice） */
  async findDescMeta(noticeId: number): Promise<RowDataPacket | null> {
    const [rows] = await this.pool.query(
      `SELECT n.content_orig AS notice_desc, n.opportunity_id AS converted_opp_id,
              n.source_notice_id AS notice_id, n.buyer_reference AS reference
         FROM notice n WHERE n.id = ? LIMIT 1`,
      [noticeId],
    );
    return (rows as RowDataPacket[])[0] ?? null;
  }

  /** 翻译源字段（新主表 notice） */
  async findForTranslation(noticeId: number): Promise<RowDataPacket | null> {
    const [rows] = await this.pool.query(
      `SELECT id, source_notice_id AS notice_id, buyer_reference AS reference,
              title_orig AS title, content_orig AS description,
              opportunity_id AS converted_opp_id
         FROM notice WHERE id = ? LIMIT 1`,
      [noticeId],
    );
    return (rows as RowDataPacket[])[0] ?? null;
  }
}

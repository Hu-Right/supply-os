/**
 * 公告交互数据访问层
 * Notice Interaction Repository
 *
 * @module server/repos/notices/notice-interaction.repo
 * @description 操作 user_notice_views 表。
 */
import type { Pool } from "mysql2/promise";

export class NoticeInteractionRepo {
  constructor(private pool: Pool) {}

  /** 记录公告浏览流水 */
  async insertView(params: { userId: number; noticeId: number; ip: string }): Promise<void> {
    await this.pool.execute(
      `INSERT INTO user_notice_views (user_id, notice_id, viewed_at, ip)
       VALUES (?, ?, NOW(), ?)`,
      [params.userId, params.noticeId, params.ip],
    );
  }
}

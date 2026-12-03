/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 商机数据访问层
 * Opportunities Repository
 *
 * @module repos/opportunities.repo
 * @description 商机列表/详情全部读 notice 主表；旧 bid_opportunities 已退役。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { loadOpportunityViewById } from "../services/notices/opportunity-view";

/** 商机列表行（未过期，最多 80 条） */
export interface OpportunityListItemRow {
  id: number;
  title: string | null;
  reference: string | null;
  notice_type: string | null;
  agency: string | null;
  country: string | null;
  deadline: string | null;
  deadline_ts: number | null;
  /** 排序键（STORED 生成列）；DISTINCT 查询要求 ORDER BY 列必须出现在 SELECT 列表 */
  deadline_sec: number | null;
  estimated_value: string | null;
  description: string | null;
  industry: string | null;
  source_url: string | null;
}

export class OpportunitiesRepo {
  constructor(private pool: Pool) {}

  /**
   * 未过期商机列表（有界 80 条，按截止时间升序）
   *
   * R3' B2：原 `codeId` 入参走 `旧品类字典表` 定级别 + `旧商机桥表`
   * 做 levelN_id 等值过滤，随字典退役整段摘除（商机表无 UGT 列可接盘，见 route 注释）。
   */
  async listOpportunities(): Promise<OpportunityListItemRow[]> {
    const [rows] = await this.pool.query(
      `SELECT n.id, n.title_orig AS title, n.buyer_reference AS reference,
              COALESCE(n.procurement_type_raw, CAST(n.procurement_type AS CHAR)) AS notice_type,
              COALESCE(n.buyer_name_zh, n.buyer_name_raw) AS agency,
              n.country_code AS country,
              FROM_UNIXTIME(NULLIF(n.deadline_at, 0)) AS deadline,
              n.deadline_at AS deadline_ts, n.deadline_at AS deadline_sec,
              COALESCE(n.amount_raw, CAST(n.amount_value AS CHAR)) AS estimated_value,
              n.content_orig AS description, n.industry_code AS industry,
              n.source_url
         FROM notice n
        WHERE n.is_opportunity = 1
          AND n.lifecycle = 1
          AND (n.deadline_at IS NULL OR n.deadline_at = 0 OR n.deadline_at >= UNIX_TIMESTAMP())
        ORDER BY (n.deadline_at IS NULL OR n.deadline_at = 0), n.deadline_at ASC, n.id DESC
        LIMIT 80`,
    );
    return rows as OpportunityListItemRow[];
  }

  /**
   * 商机译文缓存（无缓存返回 null）
   */
  async findTranslationCache(
    opportunityId: number,
    lang: string,
  ): Promise<RowDataPacket | null> {
    const [rows] = await this.pool.query(
      "SELECT title_tr, description_tr FROM opportunity_translations WHERE opportunity_id = ? AND lang = ? LIMIT 1",
      [opportunityId, lang],
    );
    return (rows as RowDataPacket[])[0] ?? null;
  }

  /** 商机标题与描述（翻译源） */
  async findTextById(
    opportunityId: number,
  ): Promise<RowDataPacket | null> {
    const [rows] = await this.pool.query(
      "SELECT title_orig AS title, content_orig AS description FROM notice WHERE id = ? LIMIT 1",
      [opportunityId],
    );
    return (rows as RowDataPacket[])[0] ?? null;
  }

  /** 商机译文缓存 upsert */
  async upsertTranslation(
    opportunityId: number,
    lang: string,
    titleTr: string,
    descriptionTr: string,
    model: string,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO opportunity_translations (opportunity_id, lang, title_tr, description_tr, model)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title_tr = VALUES(title_tr), description_tr = VALUES(description_tr), model = VALUES(model)`,
      [opportunityId, lang, titleTr, descriptionTr, model],
    );
  }

  /** 按 id 查商机完整字段（报告生成用）
   *  P3-12 安全修复：显式列清单替代 SELECT *，与 mergeBidReportRow 消费字段对齐，
   *  避免表结构变更时意外泄露新增敏感列 */
  async findFullById(opportunityId: number): Promise<RowDataPacket | null> {
    return loadOpportunityViewById(this.pool, opportunityId);
  }

  /** 按 id 查商机存在性（解锁入口先验存在；字段拉取交给 findFullById）*/
  async findById(opportunityId: number): Promise<RowDataPacket | null> {
    const [rows] = await this.pool.query(
      "SELECT id FROM notice WHERE id = ? LIMIT 1",
      [opportunityId],
    );
    return (rows as RowDataPacket[])[0] ?? null;
  }

  /*
   * R3' B3 删除：upsertInterestCode（兴趣码 upsert，写 code_id）。
   * 删的理由不是「用了字典」这么简单：它是零调用者的死代码（git grep 全仓仅命中定义本身），
   * 且与唯一的活路径（旧字典版 interest.ts 的 persistUserInterestCodes） 语义不一致——
   * 它走固定 weight=2.50 / 重复 +0.50，绕过了 T-E3 的白名单与 LEAST(500) 软上限。
   * 留着就是一个陷阱：谁哪天拿它去接解锁流，会静默绕过两道闸门。活路径只保留一条。
   */
}

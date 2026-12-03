/**
 * 精选/报告商机视图（notice 主表 + 抽取子表）
 *
 * @module server/services/notices/featured
 * @description 2026-12-04：不再读 bid_opportunities。报告/翻译需要的历史字段
 *              由 opportunity-view 从 notice + notice_extract + notice_requirement
 *              + notice_item + notice_doc 现场拼装。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { loadOpportunityViewForNotice, type OpportunityViewRow } from "./opportunity-view";

/** 公告标识字段（调用方传入的行子集，字段可能缺失） */
interface NoticeIdentity {
  id?: number | string;
  notice_pk?: number | string;
  converted_opp_id?: number | string | null;
  notice_id?: string | number;
  reference?: string;
  title?: string;
  [key: string]: unknown;
}

export async function findQualifiedOpportunityForNotice(
  dbPool: Pool,
  notice: NoticeIdentity,
): Promise<OpportunityViewRow | null> {
  return loadOpportunityViewForNotice(dbPool, notice);
}

export type { OpportunityViewRow, RowDataPacket };

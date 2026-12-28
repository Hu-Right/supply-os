/**
 * 定标 / 短名单的契约层
 *
 * @module lib/services/procurement/awards-types
 * @description 从 awards.ts 拆出：中标行、定标结果、定标视图、短名单视图与结果。
 *              纯类型，不含数据库访问。
 */
import type { RowDataPacket } from "mysql2/promise";
export interface AwardRow extends RowDataPacket {
  id: number;
  project_id: number;
  version_no: number;
  tender_id: number;
  kind: string;
  response_id: number | null;
  supplier_id: number;
  amount: string | null;
  currency: string | null;
  reason: string;
  decided_by: number;
  created_ts: number;
}

export type AwardResult =
  | { ok: true; awardId: number; supplierId: number; amount: string | null }
  | {
      ok: false;
      reason:
        | "not_found"
        | "forbidden"
        | "not_opened"
        | "award_exists"
        | "response_invalid"
        | "not_lowest"
        | "state_invalid"
        | "use_shortlist";
    };

export interface AwardView {
  projectId: number;
  supplierId: number;
  company: string;
  amount: string | null;
  currency: string | null;
  reason: string;
  decidedAt: number;
  reference: string;
}

export interface ShortlistEntryView {
  awardId: number;
  supplierId: number;
  company: string;
  reason: string;
  decidedAt: number;
}

export type ShortlistResult =
  | { ok: true; awardIds: number[]; supplierIds: number[] }
  | {
      ok: false;
      reason:
        | "not_found"
        | "forbidden"
        | "state_invalid"
        | "not_opened"
        | "shortlist_exists"
        | "response_invalid"
        | "reason_required"
        | "empty_selection";
    };

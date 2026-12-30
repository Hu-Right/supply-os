/**
 * 供应商响应 / 采购方比价的契约层
 *
 * @module lib/services/procurement/responses-types
 * @description 从 responses.ts 拆出：行形状、入参/出参、草稿 patch、提交回执、
 *              采购方摘要与比价矩阵。纯类型，不含数据库访问。
 */
import type { RowDataPacket } from "mysql2/promise";
import type { SupplierTypeDeclaration } from "@/shared/constants/procurement-supplier-type";
export interface SupplierTenderRow extends RowDataPacket {
  id: number;
  project_id: number;
  version_no: number;
  tender_no: string;
  publish_mode: string;
  sealed: number;
  award_method: string;
  status: string;
  published_at: number;
  deadline_at: number | null;
  opened_ts: number | null;
}

export interface ResponseRow extends RowDataPacket {
  id: number;
  project_id: number;
  version_no: number;
  tender_id: number;
  supplier_id: number;
  user_id: number;
  method: string;
  status: string;
  currency: string;
  incoterm: string | null;
  incoterm_place: string | null;
  validity_days: number | null;
  lead_time_days: number | null;
  tax_included: number;
  remark: string | null;
  supplier_type_declaration: string | null;
  receipt_no: string | null;
  receipt_hash: string | null;
  sealed_until: number;
  submitted_ts: number | null;
  withdrawn_ts: number | null;
  created_ts: number;
  updated_ts: number;
}

export interface ResponseItemRow extends RowDataPacket {
  id: number;
  response_id: number;
  item_id: number | null;
  lot_id: number | null;
  seq: number;
  unit_price: string | null;
  quantity: string | null;
  uom: string | null;
  lead_time_days: number | null;
  moq: string | null;
  brand_model: string | null;
  compliance: unknown;
  remark: string | null;
}

export interface ResponseFileRow extends RowDataPacket {
  id: number;
  response_id: number;
  envelope: string;
  doc_kind: string;
  file_key: string;
  file_name: string;
  file_hash: string;
  file_size: number;
  created_ts: number;
}

export interface ResponseItemInput {
  itemId?: number | null;
  lotId?: number | null;
  unitPrice?: string | number | null;
  quantity?: string | number | null;
  uom?: string | null;
  leadTimeDays?: number | null;
  moq?: string | number | null;
  brandModel?: string | null;
  compliance?: unknown;
  remark?: string | null;
}

/** 业务结果：成功带数据，失败带语义化原因（路由层映射为错误码） */
export type ResponseResult<T> =
  | ({ ok: true } & T)
  | {
      ok: false;
      reason:
        | "not_found"
        | "forbidden"
        | "project_not_published"
        | "tender_not_open"
        | "closed"
        | "state_invalid"
        | "no_items"
        | "eoi_content_required"
        | "rfp_envelope_required"
        | "rfq_terms_required"
        | "rfq_items_incomplete"
        | "above_max_price"
        | "currency_mismatch"
        | "certification_missing"
        | "supplier_type_required";
      /** certification_missing 时缺失的强制认证名称 */
      missingCertNames?: string[];
    };

export interface ResponseDetail {
  response: ResponseRow;
  items: ResponseItemRow[];
  files: ResponseFileRow[];
  total: string;
  currency: string;
}

export interface ResponsePatch {
  currency?: string;
  incoterm?: string | null;
  incotermPlace?: string | null;
  validityDays?: number | null;
  leadTimeDays?: number | null;
  taxIncluded?: boolean;
  remark?: string | null;
  supplierTypeDeclaration?: SupplierTypeDeclaration | null;
  /** 传了就整组替换（P0 明细量小，避免行级 diff 的合并复杂度） */
  items?: ResponseItemInput[];
}

export interface SubmitResult {
  responseId: number;
  status: string;
  receiptNo: string;
  receiptHash: string;
  submittedAt: number;
  duplicate?: boolean;
}

export interface BuyerResponseSummary {
  opened: boolean;
  count: number;
  items: Array<{
    responseId: number;
    supplierId: number;
    company: string;
    status: string;
    total: string | null;
    currency: string | null;
    submittedAt: number | null;
    supplierTypeDeclaration: SupplierTypeDeclaration | null;
    complianceStatus: string;
    complianceNote: string | null;
    incoterm: string | null;
    incotermPlace: string | null;
    validityDays: number | null;
    leadTimeDays: number | null;
    taxIncluded: boolean;
    remark: string | null;
    files: Array<{ fileName: string; fileUrl: string }>;
  }>;
}

export interface CompareItemOffer {
  supplierId: number;
  company: string;
  unitPrice: string | null;
  leadTimeDays: number | null;
  brandModel: string | null;
  remark: string | null;
}

export interface CompareMatrix {
  tender: { id: number; deadlineAt: number | null; openedAt: number | null; awardMethod: string; sealed: boolean };
  items: Array<{
    itemId: number | null;
    lotId: number | null;
    name: string;
    spec: string | null;
    quantity: string | null;
    unit: string | null;
    offers: CompareItemOffer[];
  }>;
  totals: Array<{
    responseId: number; supplierId: number; company: string;
    total: string | null; currency: string | null; complianceStatus: string;
  }>;
}

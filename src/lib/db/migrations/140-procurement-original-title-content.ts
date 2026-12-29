/**
 * 迁移 140 · 平台采购需求的标题和背景以原文列为准
 *
 * 平台用户填写的标题/采购背景就是原文，不再复制到 title_zh/content_zh。
 * 有效视图仍按语言内容优先、缺失才回退原文；历史平台 RFQ 的中文副本清空，
 * 展示时自然回退 title_orig/content_orig。title_en 属于历史英文数据，不清理。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

const req = (title: string) => `(SELECT r.raw_text FROM notice_requirement r
  WHERE r.extract_id = n.active_extract_id AND r.title = '${title}'
  ORDER BY r.seq LIMIT 1)`;
const primaryUgt = `(SELECT l.code FROM notice_ugt_label l
  WHERE l.notice_id = n.id AND l.is_primary = 1
  ORDER BY l.created_at, l.code LIMIT 1)`;

export const migration: Migration = {
  version: 140,
  name: "procurement_original_title_content",
  async up(dbPool: Pool): Promise<void> {
    await dbPool.query(
      `CREATE OR REPLACE VIEW procurement_projects_effective AS
       SELECT w.id, w.reference, w.buyer_id, w.version_no, w.status, w.source_type,
              w.partner_account_id, w.partner_board_id, w.buyer_name, w.buyer_type,
              w.contact_email, w.source_url, w.review_note, w.close_reason,
              COALESCE(NULLIF(n.title_zh, ''), n.title_orig) AS title_zh,
              n.title_en,
              COALESCE(NULLIF(n.content_zh, ''), n.content_orig) AS background,
              w.purpose, w.internal_project_no, w.object_types, w.method,
              w.budget_amount, w.budget_currency, w.budget_public,
              ${req("交付国家")} AS delivery_country,
              ${req("交付城市")} AS delivery_city,
              ${req("交付地址")} AS delivery_address,
              w.deadline_date,
              ${req("安装/培训要求")} AS install_needs,
              ${req("物流与清关要求")} AS logistics_note,
              n.incoterm, n.payment_terms,
              ${req("保证金要求")} AS guarantees,
              ${req("供应商资格要求")} AS supplier_quals,
              n.deadline_at AS quote_deadline_at,
              w.supplier_confirm_date, w.contract_date, w.compliance, w.authorize_publish,
              w.contact_disclosure, ${primaryUgt} AS primary_ugt_code,
              w.requirement_verify, w.fund_verify, w.submitted_at, w.published_at,
              w.created_at, w.updated_at, w.notice_pk,
              ${req("使用环境/工况")} AS usage_env,
              w.incoterm_version, w.batch_delivery, ${req("分批交付说明")} AS batch_note,
              ${req("资金来源")} AS funding_source, w.contracting_mode,
              ${req("质量公差")} AS qty_tolerance, w.cert_requirements,
              n.country_code AS delivery_country_code, w.incoterm_place, w.guarantee_config,
              w.supplier_type, w.removed_ts, w.allow_partial_bid, w.max_award_lots,
              w.partner_authorization_id, w.duplicate_of_project_id,
              CAST(REPLACE(SUBSTRING_INDEX(${req("最高限价")}, ' ', -1), ',', '') AS DECIMAL(20,2))
                AS max_price_amount,
              ${req("其他补充事宜")} AS other_notes
         FROM procurement_projects w
         LEFT JOIN notice n ON n.id = w.notice_pk`,
    );
    await dbPool.query(
      `UPDATE notice SET title_zh = NULL, content_zh = NULL
        WHERE entry_source = 2 AND rfq_status IS NOT NULL`,
    );
  },
};

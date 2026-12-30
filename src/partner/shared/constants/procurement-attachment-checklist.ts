/**
 * 采购需求说明书编写提示与常用术语。
 *
 * 需求说明书模板（platform-file-pack）从本文件带入填写提示；不再单独提供
 * 页面“附件编写提醒”或独立 Word 下载。具体文案在 procurement i18n 命名空间。
 */
export const PROCUREMENT_ATTACHMENT_CHECKLIST = [
  { id: "technical", titleKey: "pc_attach_checklist_technical_title", detailKey: "pc_attach_checklist_technical_desc" },
  { id: "environment", titleKey: "pc_attach_checklist_environment_title", detailKey: "pc_attach_checklist_environment_desc" },
  { id: "scope", titleKey: "pc_attach_checklist_scope_title", detailKey: "pc_attach_checklist_scope_desc" },
  { id: "delivery", titleKey: "pc_attach_checklist_delivery_title", detailKey: "pc_attach_checklist_delivery_desc" },
  { id: "acceptance", titleKey: "pc_attach_checklist_acceptance_title", detailKey: "pc_attach_checklist_acceptance_desc" },
  { id: "qualification", titleKey: "pc_attach_checklist_qualification_title", detailKey: "pc_attach_checklist_qualification_desc" },
  { id: "commercial", titleKey: "pc_attach_checklist_commercial_title", detailKey: "pc_attach_checklist_commercial_desc" },
  { id: "contract", titleKey: "pc_attach_checklist_contract_title", detailKey: "pc_attach_checklist_contract_desc" },
  { id: "restrictions", titleKey: "pc_attach_checklist_restrictions_title", detailKey: "pc_attach_checklist_restrictions_desc" },
] as const;

/** 招投标术语提示（并入需求说明书模板附录）。 */
export const PROCUREMENT_BIDDING_GLOSSARY = [
  { id: "lots", titleKey: "pc_attach_glossary_lots_title", descKey: "pc_attach_glossary_lots_desc" },
  { id: "consortium", titleKey: "pc_attach_glossary_consortium_title", descKey: "pc_attach_glossary_consortium_desc" },
  { id: "periods", titleKey: "pc_attach_glossary_periods_title", descKey: "pc_attach_glossary_periods_desc" },
  { id: "guarantees", titleKey: "pc_attach_glossary_guarantees_title", descKey: "pc_attach_glossary_guarantees_desc" },
  { id: "evaluation", titleKey: "pc_attach_glossary_evaluation_title", descKey: "pc_attach_glossary_evaluation_desc" },
  { id: "deviations", titleKey: "pc_attach_glossary_deviations_title", descKey: "pc_attach_glossary_deviations_desc" },
  { id: "evidence", titleKey: "pc_attach_glossary_evidence_title", descKey: "pc_attach_glossary_evidence_desc" },
  { id: "tradeTerms", titleKey: "pc_attach_glossary_trade_terms_title", descKey: "pc_attach_glossary_trade_terms_desc" },
  { id: "authorization", titleKey: "pc_attach_glossary_authorization_title", descKey: "pc_attach_glossary_authorization_desc" },
  { id: "quoteScope", titleKey: "pc_attach_glossary_quote_scope_title", descKey: "pc_attach_glossary_quote_scope_desc" },
  { id: "tolerance", titleKey: "pc_attach_glossary_tolerance_title", descKey: "pc_attach_glossary_tolerance_desc" },
  { id: "installation", titleKey: "pc_attach_glossary_installation_title", descKey: "pc_attach_glossary_installation_desc" },
  { id: "contracting", titleKey: "pc_attach_glossary_contracting_title", descKey: "pc_attach_glossary_contracting_desc" },
  { id: "milestones", titleKey: "pc_attach_glossary_milestones_title", descKey: "pc_attach_glossary_milestones_desc" },
  { id: "itemized", titleKey: "pc_attach_glossary_itemized_title", descKey: "pc_attach_glossary_itemized_desc" },
] as const;

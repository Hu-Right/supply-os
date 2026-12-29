/** 已迁移到 notice_requirement 的采购字段及其公告要求标题。 */
export const NOTICE_REQUIREMENT_FIELD_TITLES = {
  supplier_quals: "供应商资格要求",
  usage_env: "使用环境/工况",
  install_needs: "安装/培训要求",
  logistics_note: "物流与清关要求",
  batch_note: "分批交付说明",
  guarantees: "保证金要求",
  funding_source: "资金来源",
  qty_tolerance: "质量公差",
  other_notes: "其他补充事宜",
  delivery_country: "交付国家",
  delivery_city: "交付城市",
  delivery_address: "交付地址",
} as const;

export type NoticeRequirementProjectField = keyof typeof NOTICE_REQUIREMENT_FIELD_TITLES;

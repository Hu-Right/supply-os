# ADR-0051：RFQ 供应商类型声明与提交校验

- 状态：已接受（2026-12-28）
- 迁移：`125-response-supplier-type-declaration`

## 决策

1. 在 `procurement_responses` 增加 `supplier_type_declaration`，供应商可声明：
   `manufacturer / authorized_agent / trader / other`。
2. 报价页在采购方 `supplierType` 非 `any` 时展示供应商类型下拉，草稿保存并校验。
3. 提交时按同一规则校验：
   - `manufacturer_only` 只接受 `manufacturer`；
   - `manufacturer_or_agent` 接受 `manufacturer` 或 `authorized_agent`；
   - `any` 不限制；不满足返回 `supplier_type_required`，不生成回执。
4. 声明随报价提交写入回执哈希 extra 和响应快照，作为“提交时冻结”的报价条件。
5. 采购方响应摘要返回该声明，合规审查列表显示供应商类型声明；未声明显示“未声明”。

## 边界

- 该字段是供应商自我声明，不是对营业执照/厂商协议的自动鉴真；
  资格真实性仍由采购方的资格与符合性审查确认。
- 旧草稿未声明时仍可保存，但采购方有类型限制时必须在提交前补齐。

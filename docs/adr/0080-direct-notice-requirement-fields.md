# ADR-0080：公告要求文本直接进入 notice_requirement

- 状态：已接受（2026-12-29）
- 迁移：`135-drop-duplicate-notice-requirement-columns`（已执行）

## 决策

以下字段不再存储于采购项目表，由 notice_requirement 的固定标题行承载：

- `supplier_quals` → 供应商资格要求
- `usage_env` → 使用环境/工况
- `install_needs` → 安装/培训要求
- `logistics_note` → 物流与清关要求
- `batch_note` → 分批交付说明
- `guarantees` → 保证金要求
- `funding_source` → 资金来源
- `qty_tolerance` → 质量公差
- `other_notes` → 其他补充事宜

## 实现

1. 回填工具为 5 个历史 RFQ 补齐了 notice 子表；
2. `updateProject` 对这些字段不再 UPDATE 项目表，而是作为 override 传给
   `syncProjectNoticeDraft`；
3. 草稿同步改从 `procurement_projects_effective` 读取旧值，并叠加 overrides 后
   重写 notice_requirement；
4. 有效视图按标题从当前 active extract 的 notice_requirement 读回这些字段；
5. 复制草稿不再复制这些项目列，源值从 notice 聚合取得；
6. 数据库删除对应 9 个重复列；
7. 真实库事务验证：修改供应商资格、使用环境、其他补充事宜后，
   notice_requirement 得到新 raw_text，通过有效视图也能读回新值。

## 仍未完成

- 最高限价、交付地点、cert_requirements 等仍是项目表结构化字段；
- 预算、采购方式、合规、保证金配置等仍由采购项目表保存；
- 标包、品目仍以 procurement 表为编辑和报价源。

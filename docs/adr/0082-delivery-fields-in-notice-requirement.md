# ADR-0082：交付国家/城市/地址只保存在 notice_requirement

- 状态：已接受（2026-12-29）
- 迁移：`137-drop-duplicate-delivery-columns`（已执行）

## 决策

1. 发布/草稿同步时，将：
   - `delivery_country` 写为 notice_requirement「交付国家」；
   - `delivery_city` 写为「交付城市」；
   - `delivery_address` 写为「交付地址」。
2. `updateProject` 对这三个字段不再写采购项目表，作为 override 进入 notice 同步；
3. 有效视图从当前 active extract 的同标题要求读回三字段；
4. 复制草稿时从源 notice 聚合复制这三字段；
5. 迁移前先执行回填，确认历史 RFQ 的 notice_requirement 中已有对应标题；
6. 数据库删除 `delivery_country/delivery_city/delivery_address`；
7. 迁移后有效视图仍能读回原值（例如项目 132 的“阿富汗 / fewds”）。

## 仍未完成

- `cert_requirements` 仍是采购项目表的结构化数组；
- 预算、采购方式、采购对象类型、合规、保证金配置等仍保留在采购项目表；
- `primary_ugt_code` 仍由项目表/提交路径写入。

# ADR-0084：交付国家代码只保存在 notice.country_code

- 状态：已接受（2026-12-29）
- 迁移：`139-drop-duplicate-delivery-country-code`（已执行）

## 决策

1. notice 的主国家字段 `country_code` 改为优先由 `delivery_country_code` 生成，
   不再只靠中文国家名推断；
2. 回填后，项目 132/145/203 的 notice.country_code 分别为 AF/CD/BV；
3. 有效视图的 `delivery_country_code` 改为直接读取 notice.country_code；
4. 表单修改该字段作为 override 进入 notice 同步，不再写采购项目表；
5. 复制草稿从源 notice 得到国家代码；
6. 删除 `procurement_projects.delivery_country_code`。

## 效果

交付国家名称来自 notice_requirement「交付国家」，
交付国家代码来自 notice.country_code，两者由通知聚合统一对外提供。

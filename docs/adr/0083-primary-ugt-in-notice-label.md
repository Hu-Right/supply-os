# ADR-0083：主采购品类改由 notice_ugt_label 承载

- 状态：已接受（2026-12-29）
- 迁移：`138-drop-duplicate-primary-ugt`（已执行）

## 决策

1. `primary_ugt_code` 不再保存在 `procurement_projects`；
2. 有效视图从 `notice_ugt_label` 中当前 `is_primary=1` 的标签读取该字段；
3. 表单更新主品类时作为 override 进入 notice 同步，写入/替换 notice 的
   主 UGT 标签；
4. 提交时取第一条明细的 UGT 或现有主品类作为新主 UGT，改为在提交事务内
   调用 notice 同步，不再同时写采购项目列；
5. 复制草稿从源 notice 聚合读取主 UGT；
6. 查重视图、审核队列视图同步改用 notice 标签；
7. 数据库删除 `primary_ugt_code` 列；
8. 真实库事务验证：将主品类更新为 UGT-0607 后，notice_ugt_label 出现
   primary 标签并可通过有效视图读回。

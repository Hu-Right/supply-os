# ADR-0077：采购项目有效读视图

- 状态：已接受（2026-12-29）
- 迁移：`131-procurement-project-effective-view`（已执行）

## 决策

1. `notice_rfq` 增加 `internal_project_no`，并回填。
2. 新建视图 `procurement_projects_effective`，按原 `procurement_projects` 列顺序输出：
   - 流程字段：从采购项目表取；
   - 公告字段：`title_zh/title_en/background/incoterm/payment_terms/quote_deadline_at`
     从 notice 取；
   - 采购配置：purpose、method、budget、交付地址、环境、验收、合规、品类、
     上限等从 notice_rfq 取。
3. 后续查询逐步改为该视图；视图中公告字段不再来自采购项目表缓存。
4. 当前视图仍保留流程字段来自 procurement_projects，且项目表本身仍写入重复字段，
   直到读路径切换完成再停写、删列。

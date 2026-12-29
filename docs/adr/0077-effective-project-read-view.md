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
5. 已将 procurement 服务与 API 中 `FROM/JOIN procurement_projects` 的读取
   全部切换为 `procurement_projects_effective`（67 处），测试 SQL 夹具同步更新。
   草稿同步仍读采购源表，用于把最新表单值写入 notice/notice_rfq。
6. 实际库中验证 `SELECT ... FROM procurement_projects_effective ... FOR UPDATE` 可用，
   并验证 updateProject 后通过有效视图读取到最新数据。
7. ADR-0078 已移除 notice_rfq；当前视图的其余采购配置字段改回从
   procurement_projects 读取，公开公告字段仍来自 notice。

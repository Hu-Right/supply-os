# ADR-0079：标题/正文/贸易条件/截止时间改为 notice 直达

- 状态：已接受（2026-12-29）
- 迁移：`133-effective-view-notice-authoritative`、`134-drop-duplicate-notice-main-columns`（已执行）

## 决策

1. `updateProject` 对以下六个字段不再更新 `procurement_projects`，而是直接作为
   override 写入同一 notice 草稿：
   `title_zh`、`title_en`、`background`、`incoterm`、`payment_terms`、`quote_deadline_at`。
2. 同步函数先读 notice 覆盖旧项目值，再叠加本次表单改动，确保标题/正文变更
   不会被后续附件、明细、方式判定等同步覆盖。
3. 复制草稿时不再复制上述六列，而是用源 notice 的字段值创建并同步新 notice。
4. 报价截止延期只更新 notice 与通知/时间点，不再回写项目的 `quote_deadline_at`。
5. 视图 `procurement_projects_effective` 及 `v_procurement_active_duplicate_keys`、
   `v_procurement_review_queue` 已断开这六列的项目表依赖。
6. 数据库正式删除列：
   - `procurement_projects.title_zh`
   - `title_en`
   - `background`
   - `incoterm`
   - `payment_terms`
   - `quote_deadline_at`
7. 真实库事务验证：新建草稿 + 更新标题/英文标题/付款条件后，notice 写入新值，
   有效视图读到新值，操作最终回滚。

## 尚未完成

- 其余采购配置仍由采购项目表保存（方法和预算等尚未迁移）；
- 品目/标包的编辑源仍为 procurement 表；
- 其余公告字段（服务商资格、使用环境、上限等）仍按当前双轨方式保留待后续收口。

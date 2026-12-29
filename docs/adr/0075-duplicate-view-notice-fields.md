# ADR-0075：查重视图读取 notice 标题与截止时间

- 状态：已接受（2026-12-29）
- 迁移：`129-duplicate-view-notice-fields`（已执行）

## 决策

1. `v_procurement_active_duplicate_keys` 左连接 notice：
   - `title_zh` 优先取 notice，notice 标题为空才回退项目标题；
   - `deadline_at` 优先取 notice.deadline_at，回退项目 quote_deadline_at；
   - 买家、主品类、状态、reference 仍来自项目流程表。
2. 项目详情的 `duplicateOf` 标题也优先取 notice 标题。
3. 查重视图不依赖采购项目表里的公告标题缓存，后续可随公告字段清理逐步收敛。

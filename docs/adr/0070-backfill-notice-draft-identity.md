# ADR-0070：回填既有 RFQ 的 notice 草稿身份

- 状态：已接受（2026-12-29）
- 前置：ADR-0069
- 迁移：`128-backfill-rfq-notice-drafts`（已执行）

## 决策

给 `procurement_projects.notice_pk IS NULL` 且仍处于
`draft / need_info / submitted / under_review / approved` 的 RFQ 补 notice 草稿。

- 草稿 `rfq_status=1 / lifecycle=0`，仍不进入公开列表；
- `title_zh/title_orig/content_zh/content_orig` 暂时取项目标题与采购背景；
- `source_notice_id` 与 `buyer_reference` 取项目 reference；
- 补完后回写 `notice_pk`；
- `closed/published` 不回填，避免给已结案或已无 notice 的项目误建公告。

## 当前库结果

4 条 draft + 1 条 under_review 项目均已获得 notice 草稿，
`no_notice` 从 5 变为 0。

## 尚未完成

- 新草稿标题在 `updateProject` 时尚未同步到 notice；
- 表单内容还没有以 notice 为唯一读写源；
- 采购项目表中公告字段尚未移除。

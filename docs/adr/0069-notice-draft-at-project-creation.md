# ADR-0069：RFQ 创建草稿时即建立 notice 身份

- 状态：已接受（2026-12-29）
- 前置：ADR-0068

## 决策

1. `createProject` 在创建采购项目草稿的同一事务里创建一条 `notice` 草稿，
   并把 `procurement_projects.notice_pk` 指向它。
2. 草稿 notice 明确标记：
   - `entry_source = 2`（platform）
   - `rfq_status = 1`（draft）
   - `lifecycle = 0`（不进入公开搜索和列表）
   - `visibility = 1`
3. 公开 notice 详情读取拒绝
   `entry_source = 2 AND rfq_status = 1` 的行：
   - `getNoticeDetailDto`
   - `findPublicDetail`
   平台草稿只能走采购侧鉴权入口。
4. 这是一条身份迁移路径：之后表单编辑会把公告字段直接写入该 notice 及其子表；
   发布时把同一个 notice 切换为 `rfq_status=2 / lifecycle=1`，不再新建另一条公告。

## 尚未完成

- 表单目前仍没有把标题、正文等字段写到 notice 草稿；创建时 notice 只拿到编号和草稿状态；
- `procurement_projects` 的公告内容列尚未移除；
- 采购项目列表/公开页和报价流程还没有全部改读 notice 聚合。

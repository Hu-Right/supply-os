# ADR-0040：代理子站补齐报价截止延期

- 状态：已接受（2026-12-28）
- 涉及仓库：`partner-portal`，规则与主站 `extendProjectDeadline` 对齐

## 决策

1. 代理账号可对处于 `published` 的 RFQ 顺延报价截止，必须晚于当前截止且不超过一年；
   原因不少于 4 个字。
2. 同一事务同步：
   - `procurement_tenders.deadline_at`（只更新 status=published 的最新 tender）；
   - `procurement_projects.quote_deadline_at`；
   - 未完成响应 `sealed_until`；
   - `notice.deadline_at / deadline_state=1 / last_fetched_at` 供主站增量索引消费。
3. 延期事件沿用 `deadline_extended`，actor_type 为 `partner`，payload 带
   oldDeadlineAt、newDeadlineAt、reason、amendmentNo、noticeVersion、contentHash。
4. 代理详情页在平台已发布且仍在报价中的状态显示“延长报价截止”，日期与原因都在前端采集。

## 边界

- 不改需求版本号与提交时冻结的 revision 内容。
- 主站对采购方与已参与供应商的延期通知本轮未在代理侧复制；代理子站没有通知中心。
- 未补代理侧补遗、答疑、合同等其它发布后管理入口。

# ADR-0041：代理子站补齐补遗 / 更正

- 状态：已接受（2026-12-28）
- 涉及仓库：`partner-portal`，与主站 `publishAddendum` 使用同一数据契约

## 决策

1. 代理账号可在 RFQ 报价期内发布 `clarification`（澄清）或 `correction`（文字更正）。
2. 标题 2–120 字、正文 4–4000 字；必须确认不改变采购范围、供应商资格、
   评标办法或合同实质条款。`major` 仍直接拒绝并提示撤回重发。
3. 以追加 `procurement_events` 的方式落库，`kind=addendum_published`、`actor_type=partner`；
   payload 带 amendmentNo、noticeVersion、contentHash、changeType、声明与正文。不改 revision。
4. 代理需求详情页新增“补遗 / 更正”内联表单；发布成功后刷新详情并显示公告版本。

## 边界

- 与主站一样，公告不产生新 revision；补遗只在事件时间线中追加新公告版本。
- 未给已参与供应商发送补遗站内通知（主站有，代理子站暂无通知中心）。
- 未补代理侧的答疑和合同等其它发布后入口。

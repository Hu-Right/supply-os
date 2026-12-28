# ADR-0039：代理子站补齐发布后撤回

- 状态：已接受（2026-12-28）
- 涉及仓库：`partner-portal`，与主站 `withdrawProject` 使用同一终态口径

## 决策

1. 代理账号可撤回自己发布的 `need_info / submitted / under_review / published` 需求。
2. 撤回必须填写不少于 4 个字的原因；终态为 `closed + close_reason=withdrawn`。
3. 同事务取消未完成标讯、将 `notice` 投影 `lifecycle=0` 并刷新 `last_fetched_at`
   （供主站搜索增量抓取后移除索引），清 `platform_notice_guard`、项目 `notice_pk`，
   并追加 actor_type=`partner` 的 `withdrawn` 审计事件。
4. 需求详情页对可撤回状态显示撤回按钮，原因经弹窗采集，成功后重新加载详情。

## 边界

- 代理子站的撤回不复用主站 buyer 身份，审计 actor 记录为代理账号。
- 搜索索引仍由主站的索引同步消费 `lifecycle/last_fetched_at`；主站长时间离线时，
  索引清理会随增量同步延迟。
- 本轮只补撤回，不补代理子站的延期/补遗/答疑/合同入口。

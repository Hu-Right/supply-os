# ADR-0081：最高限价只保存在 notice_requirement

- 状态：已接受（2026-12-29）
- 迁移：`136-drop-duplicate-max-price`（已执行）

## 决策

1. 最高限价继续以 notice_requirement 固定标题“最高限价”公开，
   raw_text 为“币种 + 金额”。
2. 有效视图从当前 active extract 的同标题要求中解析出数值
   （取最后一个空格后的数值并去千分位），重新提供 `max_price_amount`。
3. 表单更新 `maxPriceAmount` 不再写 `procurement_projects`，
   只作为 override 进入 notice 同步。
4. 复制草稿时从源 notice 聚合读最高限价再写入新 notice。
5. 数据库删除 `procurement_projects.max_price_amount` 列。
6. 真实库事务验证：设置最高限价后 notice_requirement 写入
   “CNY 120000”，有效视图读回 `120000.00`。

## 说明

最高限价属于公开商务条件，进入 notice_requirement；
预算、采购方式、交付地点、结构化认证要求等仍待处理。

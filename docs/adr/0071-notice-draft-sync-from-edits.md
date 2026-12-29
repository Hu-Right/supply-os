# ADR-0071：草稿编辑同步写入 notice 聚合

- 状态：已接受（2026-12-29）
- 前置：ADR-0068 / 0069 / 0070

## 决策

1. `updateProject` 成功后调用 `syncProjectNoticeDraft`：
   - 读取当前草稿主表、买家和当前版本附件；
   - 用与发布相同的字段组装逻辑，更新同一份 notice；
   - 写明 `lifecycle=0`、`rfq_status=1`、`published_at=null`；
   - 同步 notice_doc、lot、item、requirement、ugt_label、time_point；
   - 同一 notice 版本 hash 会被复用，不重复生成 extract。
2. `replaceDraftItems` 在提交事务前同步 notice 聚合，保证标包/明细与 notice 子表同事务。
3. 草稿附件增删后也调用同步，保持 notice_doc 一致。
4. 公开读取仍拒绝平台草稿。
5. 采购方式判定/复核修正也触发 notice 草稿同步；报价截止延期时同步更新
   `notice_time_point.kind=4`（报价开启）。
6. 复制历史采购单生成新草稿时，同样为副本新建 notice 草稿并同步内容，
   不复用原项目的 notice。

## 说明

这一步是过渡状态：`procurement_projects` 仍然写入公告字段，notice 草稿也在同步。
下一步移除 procurement_projects 的公告字段并把读取切换到 notice 聚合后，才是唯一数据源。

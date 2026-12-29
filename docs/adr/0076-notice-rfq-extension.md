# ADR-0076：notice_rfq 作为公告的采购扩展表

- 状态：已被 ADR-0078 替代（2026-12-29）
- 迁移：`130-notice-rfq-extension`（已执行）

## 决策

1. `notice` 主表和既有子表继续承载对外公告字段：标题、正文、标包、品目、要求、附件、时间点。
2. 新建 `notice_rfq`（notice_id 主键，1:1 关联 notice），承载采购表单中
   没有直接对应 notice 列、但编辑/流程需要的配置字段：采购方式、预算、交付地址、
   使用环境、验收、保证金、合规、品类、期限等。
3. 迁移回填了当前所有 notice 对应项目的扩展数据（5 条）。
4. `writeNoticeAggregate` 在写入 notice 时同步写入或更新 notice_rfq，
   草稿同步与正式发布共用。
5. notice 的公开字段仍只来自 notice 及其公告子表；notice_rfq 不进入公开读取。

## 尚未完成

- 表单读写还没有切换到 notice + notice_rfq，当前仍双写 procurement_projects；
- 采购项目表公告字段尚未删除；
- 读取读取与写入还需按 notice aggregate 重接。

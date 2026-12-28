# ADR-0049：合同完成与取消通知供应商

- 状态：已接受（2026-12-28）

## 决策

1. 采购方确认合同履约完成时，通知中选供应商：
   `procurement.contract_completed`，payload 含 reference、contractNo。
2. 采购方取消草稿或已发出合同后，通知中选供应商：
   `procurement.contract_cancelled`，payload 含 reference、contractNo、reason。
3. 通知在状态与审计事件事务提交后 best-effort 发送；dedupe_key 绑定合同 id
   （取消额外绑定时间，允许先取消后重新生成新合同继续通知）。
4. 通知页类型分组与渲染器同步增加两个类型。

## 边界

- 合同取消仅发生在 draft/issued，已接受合同仍不可取消（既有状态机）。

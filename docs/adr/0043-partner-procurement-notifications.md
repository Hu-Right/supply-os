# ADR-0043：代理子站补齐采购流程站内通知

- 状态：已接受（2026-12-28）
- 涉及仓库：`partner-portal`，与主站共用 `notifications` 表、通知类型与渲染器

## 决策

1. 代理侧动作也写站内通知，复用主站的 type、payload、dedupe_key 契约：
   - 自动初审不通过 → 通知采购方（`procurement.auto_review`）；
   - 延期 → 通知采购方与已参与供应商（`procurement.deadline_extended`）；
   - 补遗 → 通知已参与供应商（`procurement.amended`）；
   - 答复提问 → 通知提问供应商（`procurement.question_answered`）。
2. 通知 best-effort：主事务成功后再写；写失败不影响合同/答疑/补遗等业务状态。
3. 延期日期使用固定 Asia/Shanghai 日期串，dedupe_key 与主站一致，避免主站/代理两条路径重复通知。
4. 代理子站没有独立通知中心，通知由共用表供主站通知页读取。

## 边界

- 不新增通知表或模板渲染器。
- 代理侧不发送合同/履约通知（合同流程目前只在主站）。

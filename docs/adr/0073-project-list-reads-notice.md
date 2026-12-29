# ADR-0073：采购列表和公开广场优先读取 notice

- 状态：已接受（2026-12-29）
- 前置：ADR-0072

## 决策

1. `listMine` 查询 `procurement_projects` 时左连接 notice，返回前用
   notice 的标题、英文标题、正文、截止时间、贸易术语、付款条件覆盖项目字段。
2. `listPlaza` 公开广场同样左连接 notice；关键词检索匹配
   `notice.title_zh` / `notice.title_en` / `notice.content_zh` / `content_orig`，
   项目字段仅在 notice 字段为空时兜底。
3. 未命中 notice（历史数据或 notice_pk 已清空）时继续使用项目字段。

## 尚未完成

- `getProjectBundle` 中的标包、明细仍读 procurement 表；
- 审批、评审、合同等查询还未切换；
- 项目表公告字段与 notice 仍双写。

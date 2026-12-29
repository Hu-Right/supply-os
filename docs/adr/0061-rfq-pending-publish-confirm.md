# ADR-0061：RFQ 复核通过后进入待发布，由采购方确认发布

- 状态：已接受（2026-12-29）
- 范围：RFQ 主站流程

## 决策

1. 新增项目状态 `approved`（待发布）。
2. RFQ 平台复核通过后：
   - 写入复核通过记录；
   - 状态变为 `approved`；
   - 不创建 tender、不写公告投影、不写公告搜索索引；
   - 采购方收到“审核通过待确认发布”通知。
3. 新增 `POST /api/procurement/projects/[id]/confirm-publish`：
   - 仅项目所有者的 `approved` RFQ 可调用；
   - 重新检查授权书、主体认证、报价截止、发布模式、答疑截止；
   - 同事务创建 tender、写入 notice 投影、守护登记、转入 `published`；
   - 已发布时幂等返回已有 tenderNo。
4. 通知新增 `procurement.approved`。
5. 采购方列表和发布页对 `approved` 显示“待发布”，提供“确认发布”。
6. `approved` 纳入重复查重视图，仍属于有效需求。
7. RFQ 仍不允许采购方绕过审核直接发布：buyer 只能在 `approved` 状态下推进到 `published`。

## 未做

- 旧的 ITB/RFP/EOI 方式暂未切换为待发布确认，继续沿用复核通过即发布；
- 审核到待发布期间若逾期，确认接口会拒绝，不支持重新排期或自动撤回；
- 报价底表、后续报价/开标/评审/结果公告完善仍在后续轮次。

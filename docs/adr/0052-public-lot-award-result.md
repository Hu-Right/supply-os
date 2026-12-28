# ADR-0052：公开中标公示支持按标包定标

- 状态：已接受（2026-12-28）

## 背景

`GET /api/procurement/projects/[id]/result` 只读 `procurement_awards.kind='award'`
的最近一条，按标包定标只写 `procurement_award_lots`，导致多包项目没有公开中标公示；
同时仓库一直没有对应的公开结果页面。

## 决策

1. 公开结果接口先确认项目 `closed + close_reason=awarded`：
   - 单笔 award 返回 `kind=single, award`（原字段兼容）；
   - 没有单笔但有按标包 award 时返回 `kind=lot, reference, awards`。
2. `listAwardLots` 的返回补充每包的 `reason / decidedAt`，供公开页面展示。
3. 新增公开页面 `/rfq/[id]/result`（无需登录），展示：
   - 需求编号；
   - 单笔：中标供应商、金额、理由、定标日期；
   - 多包：按包展示供应商、金额和定标理由。
4. 供应商在已关闭报价页和采购方响应页看到中标结果后，可点击“查看中标公示”进入该页。

## 边界

- 只展示已定标项目的最小公开信息，不展示其他供应商报价或保密资料。
- 不改变 `getPublicAward` 的既有单笔返回；多包走单独分支。

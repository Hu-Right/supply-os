# ADR-0074：结案后保留项目到 notice 的关联

- 状态：已接受（2026-12-29）

## 背景

中标、废标、撤回、到期结案时会把 notice 下架（lifecycle=0）。此前还会把
`procurement_projects.notice_pk` 清空，导致结案后的合同、归档无法再利用
同一份 notice 内容，也无法证明公告来源。

## 决策

1. 下架只把 notice 的 lifecycle 置 0，并清除公告守护/搜索索引；
2. 不再清空 `procurement_projects.notice_pk`，保留项目与原始公告的永久关联；
3. 合同生成时优先从 notice 读取标题、背景和付款条件，项目字段兜底；
4. 下架后的 notice 不进入公开搜索和列表；项目侧仍按状态控制可访问性。

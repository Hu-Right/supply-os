# ADR-0086：sitemap 静态片去脏 —— 只提交固定页与指南

- 状态：已接受（2026-12-31）
- 关联：ADR-0026（sitemap 快照与可索引集合）、ADR-0027（按国家配额）
- 涉及：`src/lib/services/seo/sitemap-static.ts`

## 1. 背景

2026-12-30 的官网可见度审计报告与 2026-12-31 线上实测均指出：

- `/sitemap/static.xml` 共 2,173 条，其中
  - 固定页 22 条 + 指南 5 条 = 27 条；
  - `?country=` 参数页 146 条；
  - 模板供应商页 2,000 条；
- 参数页是同一列表页的不同筛选态，不宜作为可积累权重的独立 URL；
- 供应商详情页字段单薄、模板化，2,000 条全量提交属于目录式薄页。

报告给出的建议是全站 sitemap 收敛到 600–1,200 个高质量页面，并在第 1–30 天把
sitemap 拆分、移出参数 URL。

## 2. 决策

`buildStaticEntries()` 只返回固定页与指南（27 条），不再提交：

1. `?country=` 参数页；
2. `/supplier/[id]` 供应商页。

两点边界：

- **不是删除页面，也不是 robots 屏蔽**：这些页面仍可访问、仍可被站内链接触达；
  只是不从 sitemap 主动提交。后续国别页做静态路径迁移后，用新 URL 重新提交。
- 本次不动公告分片（当前 4,500 条，按国家配额 30 条/国）。公告的 A 级筛选
  （预算 / 优势品类 / 重点市场）需要业务口径，另立决策后再改 `INDEXABLE` 口径。

## 3. 后果

- `/sitemap/static.xml`：2,173 → 27 条；
- sitemap 总量：6,673 → 4,527 条（公告仍 4,500）；
- `sitemap-static.ts` 不再依赖数据库，删除 `fetchSitemapCountries` /
  `fetchSitemapSuppliers` 的调用；`sitemap-sources.ts` 函数保留，供后续静态路径
  或供应商门槛方案复用；
- 新增单测 `tests/unit/lib/services/seo/sitemap-static.test.ts` 锁定该口径。

## 4. 回滚

恢复 `buildStaticEntries()` 里国别与供应商两段生成逻辑即可（git revert 本 ADR 对应提交）。

> 2026-12-31 同日追加：本 ADR 的 `/sitemap/static.xml` 随后按类型改名为
> `/sitemap/pages.xml`，旧地址 301；见 ADR-0087。

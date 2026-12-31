# ADR-0088：sitemap 公告只提交抽取确认的商机，取消国家配额

- 状态：已接受（2026-12-31）
- 关联：ADR-0026（sitemap 快照）、ADR-0027（按国家配额，本文取代其配额部分）、
  ADR-0086（静态片去脏）、ADR-0087（按类型拆分）
- 涉及：`src/lib/services/seo/indexable.ts`、`src/lib/services/seo/sitemap-snapshot.ts`

## 1. 背景

2026-12-30 的可见度报告建议 sitemap 收敛为高质量页面，并对公告做 A 级筛选。
2026-12-31 已确认当前 `is_opportunity=1` 数据由两部分组成：

- 旧的商机标记、没有抽取确认（`active_extract_id IS NULL`）：3,560 条；
- 通过指定站点做结构化抽取确认的商机（`active_extract_id IS NOT NULL`）：567 条。

同日已把旧标记的 3,560 条 `is_opportunity` 清零（不动 `opportunity_id`、不删公告），
商机集合只剩 567 条抽取确认的商机（未过期 290 条）。

用户决定：sitemap 公告**不再保留每国 30 条配额**，直接切换到抽取确认的商机。

## 2. 决策

- `SITEMAP_NOTICE_WHERE` 增加：
  `n.is_opportunity = 1 AND n.active_extract_id IS NOT NULL`；
  保留原有的 `lifecycle = 1`、平台 RFQ 过审校验与 `INDEXABLE_NOTICE_WHERE` 内容门槛。
- `selectSitemapNoticeRows()` 删除 `ROW_NUMBER() OVER (PARTITION BY country_code ...)`
  与 `perCountryLimit` 参数，改为直接查询并按 `n.id DESC` 输出（无国家配额）。
- 删除不再使用的 `SITEMAP_PER_COUNTRY_LIMIT_DEFAULT`、`resolveSitemapPerCountryLimit`、
  `SITEMAP_RANK_ORDER` 与 manifest 的 `perCountryLimit` 字段。
- 旧 ADR-0027 的配额部分被本 ADR 取代；历史 manifest 残留的 `perCountryLimit` 字段读取时忽略。

## 3. 后果

- sitemap 公告集合从 4,588 条（2026-12-31 实测）降为「抽取确认 + 内容门槛 + 未过期」的
  全部商机，当时约 **274 条**；单分片，远低于 5 万上限。
- 每国长尾覆盖收窄（此前每国 30 条的意义），这是有意的取舍：只提交高质量商机页。
- 快照 digest 变化，部署启动后的 sitemap 调度任务会重建公告快照。
- 新抽取确认的商机在 `is_opportunity=1 + active_extract_id` 写入后，下一次快照重建自动进入。

## 4. 回滚

恢复 ADR-0027 的配额实现（`ROW_NUMBER` + `perCountryLimit` + `SITEMAP_RANK_ORDER`），
并把 `SITEMAP_NOTICE_WHERE` 中的 `is_opportunity / active_extract_id` 条件移除。

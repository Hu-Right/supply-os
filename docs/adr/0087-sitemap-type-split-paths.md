# ADR-0087：sitemap 按类型拆分 —— pages.xml / notices.xml

- 状态：已接受（2026-12-31）
- 关联：ADR-0026（sitemap 快照）、ADR-0027（按国家配额）、ADR-0086（静态片去脏）
- 涉及：`src/app/sitemap/[shard]/route.ts`、`src/app/sitemap-index.xml/route.ts`、
  `src/lib/services/seo/sitemap-paths.ts`

## 1. 背景

去脏后 `/sitemap/static.xml` 只剩 22 个固定页 + 5 篇指南（27 条），而公告是另一个分片
`/sitemap/0.xml`（4,500 条）。原来的命名没有表达内容类型，且 `static` 这个名字
容易让人误以为里面还有国别/供应商。

## 2. 决策

对外 sitemap 按内容类型命名：

| 类型 | 地址 | 内容 |
|---|---|---|
| 页面 | `/sitemap/pages.xml` | 22 个固定页 + 5 篇指南（实时拼装） |
| 公告（分片 0） | `/sitemap/notices.xml` | 公告快照 0（当前 4,500 条） |
| 公告（分片 N>0） | `/sitemap/notices-N.xml` | 多分片预留 |

补充：

- `sitemap-index.xml` 只声明 `pages.xml` 与现存公告分片；`pages.xml` 条目不再套用
  公告 manifest 的 `generatedAt` 作为 lastmod（没有可信的文件更新时间就不写）。
- 旧地址 301：`/sitemap/static.xml → /sitemap/pages.xml`；
  `/sitemap/0.xml → /sitemap/notices.xml`；`/sitemap/{N}.xml → notices(-N).xml`。
- 磁盘快照文件名继续用 `runtime/seo/sitemap/{id}.xml`，只改对外 URL 层。
- 国别静态路径页（`country.xml`）、供应商（`supplier.xml`）待后续门槛落地后再建。

## 3. 后果

- 外部地址更可读，GSC/百度后台能按“页面文件 / 公告文件”分别看提交与索引数据；
- 旧地址 301 可让已抓取 sitemap 的爬虫平滑迁移；
- 新增纯函数模块 `sitemap-paths.ts`，索引与路由共用同一套命名。

## 4. 回滚

恢复路由里的 `pages.xml → static.xml` 分支、索引地址写回 `/sitemap/${id}.xml` 与
`/sitemap/static.xml` 即可。

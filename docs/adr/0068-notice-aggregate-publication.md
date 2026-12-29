# ADR-0068：平台 RFQ 发布直接写成完整 notice 聚合

- 状态：已接受（2026-12-29）
- 方向：公告内容最终以 notice 及其子表为唯一公开事实源

## 决策

1. 发布确认后，在一个事务中直接写入：
   - `notice` 主表；
   - `notice_doc` 采购文件附件；
   - `notice_lot` 标包；
   - `notice_item` 品目；
   - `notice_requirement` 资格、技术、商务和资质要求；
   - `notice_ugt_label` 品类标签；
   - `notice_time_point` 答疑截止。
6. `notice_requirement` 还写入每个标包的采购范围、资格、技术、验收、质保、
   交付和评审要求；`notice_time_point` 同时写入答疑截止和报价开启时间。
7. `notice.content_orig/content_zh` 只使用采购方填写的采购背景；
   品目与规格必须从 `notice_item` 读取，不再拼回公告正文。
8. 其余公告字段写入 `notice_requirement`：最高限价、交付地点、安装培训、
   物流清关、分批交付、保证金、资金来源、质量公差、其他补充事宜。
2. 平台公告使用一个已确认的 `notice_extract` 批次作为当前结构化快照，
   通过 `notice.active_extract_id` 关联子表；它不是 AI 抽取，而是公告版本批次。
3. 批次 hash 优先取冻结版本的 `procurement_revisions.content_hash`，
   同一版本重复发布时复用批次，不重复生成子表行。
4. 不新建字段映射表、映射数据或另一套公告表。
5. 除 notice 子表外，补充主表的平台公告字段：
   `buyer_reference`、`title_en`、`language`、`notice_kind`、`procurement_category`、
   `amount_type/state/source`、时区、`incoterm`、`payment_terms`。

## 尚未完成

- 采购表单仍先写 `procurement_projects`，发布后再写入 notice；
  下一步要让公告内容从起草阶段就只存在 notice 聚合，采购项目表只保留流程状态。
- 存量平台公告（当前库中没有已发布且带 notice 的 RFQ）无需回填。
- `notice_revision` 补遗、`notice_winner` 中标结果暂未在本轮接入。
- 现有测试与 `projection` 函数名尚未改为 notice 中心命名。

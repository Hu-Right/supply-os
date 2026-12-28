# ADR-0045：履约节点证据附件

- 状态：已接受（2026-12-28）
- 迁移：`124-contract-milestone-files`

## 决策

1. 新增 `procurement_milestone_files`，文件字节复用 `upload_files`，
   保存文件名、类型、SHA-256、大小、上传人和时间。
2. 只有中选供应商、合同已接受、节点处于 `pending/rejected` 时可上传；
   提交验收后冻结，退回后可补充；每节点最多 8 个，单文件 20MB 以内。
3. 上传写 `contract_milestone_file_added` 审计事件；合同面板的节点下展示证据链接，
   供应商在提交验收前可看到“添加证据文件”。
4. 回文件仍走 `/api/procurement/attachment-files/[filename]`：
   - 采购方（项目归属人）可读；
   - 对应中选供应商可读自己的履约证据，即使需求已关闭；
   - 其他登录用户仍视为文件不存在。

## 边界

- 不支持删除/替换已上传证据；错误文件可继续追加并在验收说明中说明。
- 只提供证据关联与下载，不生成验收证书。

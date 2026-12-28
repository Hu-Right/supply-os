# ADR-0046：履约证据文件提交前可移除

- 状态：已接受（2026-12-28）

## 决策

1. 中选供应商在节点 `pending/rejected`、合同已接受时，可移除自己上传的证据文件。
2. 移除同行内删除 `procurement_milestone_files`、追加
   `contract_milestone_file_deleted` 审计事件，并在事务提交后删除 `upload_files` 字节。
3. 提交验收后、采购方或其他供应商均不能移除；路由返回 403/409。
4. 上传文件键的扩展名由服务端按 MIME 映射生成，避免用户文件名扩展名绕过
   `attach_<project>_<uploader>_<ts>` 命名白名单导致上传 500。

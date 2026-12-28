# ADR-0053：跨仓采购发布口径对账门

- 状态：已接受（2026-12-28）

## 背景

主站与代理子站各自保留一份 `shared/constants/procurement.ts` 与向导模型常量；
此前只靠人工同步。新增对账脚本时实际发现代理侧缺少 `NO_AWARD` 关闭原因，
以及 `CONTRACT_STATUS / CONTRACT_NO_PREFIX` 两个与主站合同域同名的常量。

## 决策

1. 新增 `npm run check:procurement-parity`，从两个仓库动态加载常量并比较：
   - 状态、关闭原因、采购用途、对象类型、评审阶段/结果；
   - 采购方式可用集、发布方式、标讯/响应状态与转移；
   - 评审/定标方法、编号前缀；
   - 向导的 `OBJECT_OPTIONS / METHOD_OPTIONS / PURPOSE_OPTIONS / COMPLIANCE_OPTIONS / INSTALL_NEEDS / PAYMENT_PRESET_KEYS`。
2. 对账默认读取同级目录 `../partner-portal`，可用 `PARTNER_PORTAL_ROOT` 覆盖。
3. 先修复本次发现的代理常量缺口，再让脚本通过，输出 27 项共享定义一致。
4. 该门目前只在显式命令运行（不塞进主站 `lint`，避免主站独立 CI 缺少代理仓库时误报）。

## 边界

- 这是漂移检测，不是 TypeScript 包级单一源码；运行时实现仍需随统一版本同步改造。
- 变量跨仓库引用路径由 `PARTNER_PORTAL_ROOT` 配置，CI 若做双仓联合检查需同时检出两个仓库。

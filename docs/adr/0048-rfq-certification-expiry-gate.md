# ADR-0048：强制认证校验补上有效期

- 状态：已接受（2026-12-28）
- 依赖：ADR-0047 的 `certification_missing` 拦截

## 决策

1. 供应商持有某强制认证 code 时，再读 `certification_meta[code]`：
   - `noExpiry=true` 视为有效；
   - `validUntil` 为空/未配置视为有效期未知，不拦截旧数据；
   - `validUntil`（yyyy-MM-dd）早于当前上海业务日期，视为已过期，不计数。
2. 缺少与已过期统一按 `certification_missing` 拦截，接口文案改为
   “缺少或已过期的强制认证”。
3. 校验只读现有 `supplier.certification_tags / certification_meta`，
   不新增证书状态，也不因读取时点改变供应商档案。

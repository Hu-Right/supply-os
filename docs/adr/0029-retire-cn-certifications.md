# ADR-0029：认证字典彻底下线中国侧证书

- 状态：已接受（2026-12-11）
- 关联：ADR-0028（目标市场剥离中国侧）、迁移 108（清 `requirement_kind`）、迁移 109（本次删行）
- 涉及仓库：`supply-os`（认证字典、能力档案、供应商 tags/meta）

## 1. 背景

ADR-0028 只把 `CN` 从目标市场摘掉、清空了中国侧证书的 `requirement_kind`，但字典里的
CCC / CQC / NMPA / ORGANIC-CN / GJB9001 仍在：`/api/certifications` 还会下发，
能力档案的下拉还能选，采购方在需求单里也还能选成证书要求。用户口径是**彻底移掉**。

## 2. 决策

### 2.1 物理删除，而不是 `is_active=0`

迁移 109 按 `scope` 含 `CN` **动态识别**并删除字典行（当前 5 条，不硬编码 code，
避免漏掉后来补录的同市场条目）。

选物理删除的理由：

- 用户口径是「彻底」；`is_active=0` 会留下 5 条可被后续「全量启用」脚本复活的墓碑；
- 字典行没有外键引用：`supplier.certification_tags` / `certification_meta` 是 code 快照，
  诊断 `qual_breakdown`、采购单 `qualification_requirements_json` 都是 JSON 快照，
  删行不会产生悬空外键；
- 历史可回放：字典行可由 `a48a82ee`（150 条种子）重新灌入（见 §4 回滚）。

### 2.2 同步清理供应商已申报的 tags / meta

迁移 109 扫描 `supplier` 里 `certification_tags` / `certification_meta` 非空的行，
把这些 code 从数组与对象里剔除（大小写不敏感）。只更新真正命中的行，幂等。

副作用（可接受）：

- `supplier.data_quality_score` 是 STORED 生成列，证书数量项会随 tags 变少自动重算；
- 诊断评分里的 `heldCertCount` 会少算这几张证——但与「中国侧证书不参与本平台业务」
  的口径一致，且历史快照不重算。

### 2.3 不动的数据

- `supplier.certification`（varchar 旧列，2026-11-19 已停写，仅用于查重权重）；
- `procurement_lots.qualification_requirements_json` 等业务单据里的资质快照
  （买家当时选什么是事实，不在数据迁移里静默改写）；
- 已生成的诊断报告快照（ADR-0022：历史代次不互比不重算）。

## 3. 影响

| 面 | 变化 |
|---|---|
| `/api/certifications` | 不再下发中国侧 5 条；能力档案下拉、采购方证书选择器同步消失 |
| 能力档案 | 已申报的 CCC/CQC 等从档案列表消失（tags/meta 已清） |
| 认证字典规模 | 150 → 145（代码注释里的「150 字典」为历史口径） |
| 供应商评分 | `data_quality_score` / 诊断的证书数量派生指标随 tags 减少而重算 |
| 历史报告 | 快照不改写，仍可读到当时的证书名与缺口明细 |

## 4. 回滚

字典行可从 git 历史 `a48a82ee`（`scripts/tools/certification-dict-normalize.ts` 的 150 条种子）
重放；已清理的 supplier tags 无法从库内恢复（没有审计表），只能由供应商重新申报——
这是「彻底删除」的代价，接受。

## 5. 不做的事

- 不改写采购单/诊断的历史 JSON 快照；
- 不清理 `supplier.certification` 旧列为空（避免把「查重权重」这件无关的事一起搅动）。

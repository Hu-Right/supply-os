/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 企业信息门户行的对外视图（红线②收口点）
 *
 * @module services/enterprise/view
 * @description GET /api/user/enterprise 的 `enterprise` 字段。值来自
 *              `SupplierDirectoryRepo.findFullById`（`SELECT <PORTAL_COLUMNS> FROM supplier`，
 *              24 列白名单，历史上是 SELECT *）。“库里加列不自动上网”那道闸在
 *              仓储白名单上，本视图负责把列名改成 camelCase（复用 case-keys，不写第三份改名规则）。
 *              另有一个**非列**键 hasPendingClaim：认领状态自 2026-11-11 起由关系事实
 *              派生（ADR-0017，supplier.claim_status 已退役），由路由经
 *              `SupplierClaimRepo.hasPendingClaim(supplierId)` 查得后随视图下发。
 *
 *              列型以云库实测为准（runtime/probe-supplier-portal-cols.mjs）：
 *                - varchar/text → string；NOT NULL 列不为 null
 *                - `registered_capital` / `data_quality_score` 是 DECIMAL，本池未开
 *                  `decimalNumbers`（见 lib/db/pool.ts 编码红线注释）⇒ 驱动返回**字符串**，
 *                  这里保持字符串，不改数值形态（改了会连带影响前端展示与比较）
 *                - `established_at` 是 DATE ⇒ 驱动返回 Date，序列化后是 ISO 串；
 *                  服务端类型如实写 Date | string，前端契约写序列化后的 string
 *
 *              ⚠️ 请求侧不受本视图约束：PUT/POST body 的键仍是 supplier 列名
 *              （前端表单字段 key 就是列名，见 features/auth/components/enterprise-edit/fields.ts）。
 */
import { toCamelKeys } from "@/shared/utils/case-keys";
import { cityNameOf, provinceNameOf } from "../region-code";

export interface SupplierEnterpriseView {
  id: number;
  company: string;
  country: string;
  countryCode: string | null;
  province: string | null;
  city: string | null;
  address: string | null;
  contact: string;
  position: string | null;
  phone: string;
  email: string;
  website: string;
  legalRep: string | null;
  establishedAt: Date | string | null;
  registeredCapital: string | null;
  creditCode: string | null;
  /** 注册标识类型（uscc / hk_br / hk_cr / overseas_reg / tax_id / other），决定 creditCode 的释义 */
  creditCodeType: string | null;
  products: string | null;
  verifyStatus: string | null;
  /** 是否存在 status='pending' 的认领（supplier_claims 派生，不是 supplier 列；
   *  supplier.claim_status 已退役，ADR-0017） */
  hasPendingClaim: boolean;
  checkNote: string | null;
  /** DECIMAL(5,2) NOT NULL，无 decimalNumbers ⇒ 字符串 */
  dataQualityScore: string;
  addtime: number;
  licenseUrl: string | null;
}

/**
 * 行 → 视图。
 * 行本身已由仓储白名单 `PORTAL_COLUMNS` 投影（24 列），所以这里不裁剪、只改名 +
 * 给 NOT NULL 列上类型化兜底。hasPendingClaim 不是 supplier 列（认领状态由
 * supplier_claims 派生，claim_status 已退役），由调用方查好后传入，默认 false。
 * 改名规则复用 `shared/utils/case-keys`（与 awards / membership / notice-public 同一个实现），
 * “新列必须先登记”那道闸因此在仓储白名单上：
 * PORTAL_COLUMNS 加一行→视图与响应多一个键；路由级用例拿同一份名单推期望集，加减列时那里先响。
 */
/**
 * 证书展示名 → 对外视图。
 *
 * GET /api/user/enterprise 的 `certificationNames` 值来自能力档案聚合
 * （`listCertificationNames`，单一事实源=supplier.certification_tags + 150 字典）。
 * 虽然当前是 `string[]` 没有嵌套字段可泄漏，仍按「响应值必须过本域视图 mapper」
 * 的契约在视图层收口：将来证书要带有效期/编号时在此扩展，路由不直接透出仓储返回值。
 */
export function certificationNamesViewOf(names: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const raw of names) {
    const name = String(raw ?? "").trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

export function supplierEnterpriseViewOf(
  row: Record<string, unknown>,
  hasPendingClaim = false,
): SupplierEnterpriseView {
  const out = toCamelKeys(row);
  // NOT NULL 列不得塌成 null：前端对这些键直接 Number()/String.includes()/渲染（类型也不是 nullable）
  out.addtime = Number(row.addtime ?? 0);
  out.dataQualityScore = String(row.data_quality_score ?? "");
  out.company = String(row.company ?? "");
  out.country = String(row.country ?? "");
  out.contact = String(row.contact ?? "");
  out.phone = String(row.phone ?? "");
  out.email = String(row.email ?? "");
  out.website = String(row.website ?? "");
  // 库内只有 region_code（GB/T 2260 六位），企业信息页/编辑表单展示省/市名称
  const regionCode = (out.regionCode as string | null | undefined) ?? null;
  out.province = provinceNameOf(regionCode) || null;
  out.city = cityNameOf(regionCode) || null;
  delete out.regionCode;
  // 派生键：不来自行，显式赋值（布尔，缺省 false 表示无认领处理中）
  out.hasPendingClaim = hasPendingClaim === true;
  return out as unknown as SupplierEnterpriseView;
}

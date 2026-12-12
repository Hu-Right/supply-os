/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Supplier } from "../types/supplier";
import type { SupplierDirectoryRow } from "../repos/suppliers";
import type { SupplierIndustryInfo } from "./industry-labels";
import { maskPhone, maskEmail, splitListField } from "../utils/mask";
import { primaryCountryOf } from "./country/resolve";
import { cityNameOf, provinceNameOf } from "./region-code";
import type { CountryAliasSnapshot } from "./country/alias-store";

// ── 资料完整度 ─
// 统一口径：直接取 supplier.data_quality_score（0-100 加权分，2026-11-18 改版，后台服务层计算），
// 与后台管理端展示完全一致；此前应用层 12 字段加权算法已废弃删除。

/** DB decimal 列读出可能是字符串，统一转 0-100 数值 */
function readQualityScore(row: SupplierDirectoryRow): number {
  const n = Number(row?.data_quality_score);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 100) : 0;
}

/**
 *  supplier 行 → 前端 Supplier DTO 映射与联系方式脱敏
 *
 * @param industry 行业面视图（lib/services/industry-labels 批量装配）。给了且能解析到节点
 *                 就把行业展示从「自填文本」升级为「权威树标签 + 双语名」；不给/解析不到
 *                 则回落到主营产品首项（industry 自由文本列已于 2026-10-15 退役）。
 *
 * 名字里的 `ViewOf` 是命名红线② 的约定后缀（与 toNoticeView / awardViewOf / engineeringItemViewOf 同族）：
 * 规则二靠它认出「该出口已经过视图」。旧名 mapSupplierRow 不是不好，而是静态面看不见它，
 * 于是两个供应商端点一直占着整块透出登记位。
 */
export function supplierViewOf(
  row: SupplierDirectoryRow,
  industry?: SupplierIndustryInfo | null,
  snap?: CountryAliasSnapshot,
  /** 归属产业带（industry_belt 批量装配，见 industry-belt.repo.beltsBySupplierIds）；空数组不出字段 */
  belts?: Array<{ id: number; name: string; level: "national" | "province" }>,
): Supplier {
  const industryText = splitListField(row.products)[0] || "其他";
  const standard = industry?.primary ?? null;
  // 有标准标签 → 中英文名各取一侧（英文是 ISIC 官方名）；无 → 两列同原文（旧行为）
  const industryZh = standard ? standard.nameZh : industryText;
  const industryEn = standard ? standard.nameEn : industryText;
  const productsZh = splitListField(row.products);
  const cityZh = cityNameOf(row.region_code) || provinceNameOf(row.region_code) || "—";
  const companyName = String(row.company || "").trim();
  const isInternational = Boolean(row.country_code) && row.country_code !== "CN";
  const countryRaw = String(row.country || "").trim();
  const countryKey = countryRaw || "China";
  // 国家展示走表（country_aliases）：命中取 name_i18n.zh + canonical，未命中回原值（无静态字典兼底）。
  const centry = snap ? primaryCountryOf(countryKey, snap) : undefined;
  return {
    id: `sup-db-${row.id}`,
    nameZh: companyName,
    nameEn: companyName, // 公司名保留真实原文，不翻译
    type: isInternational ? "international" : "domestic",
    industryZh,
    industryEn,
    industryCode: standard?.code,
    industryText,
    industryPathZh: standard ? industry?.pathZh : undefined,
    industryPathEn: standard ? industry?.pathEn : undefined,
    industryTags: standard ? industry?.tags : undefined,
    belts: belts && belts.length > 0 ? belts : undefined,
    // supplier.country 展示统一走表解析（与归一同一入口）
    countryZh: centry?.zh || centry?.canonical || countryKey,
    countryEn: centry?.canonical || countryKey,
    cityZh,
    cityEn: cityZh,
    mainProductsZh: productsZh,
    mainProductsEn: productsZh,
    complianceLabelsZh: row.certification ? splitListField(row.certification) : [],
    complianceLabelsEn: row.certification ? splitListField(row.certification) : [],
    contactPerson: row.contact || "",
    contactEmail: maskEmail(row.email),
    contactPhone: maskPhone(row.phone),
    status: "approved",
    dataCompleteness: readQualityScore(row),
  };
}




